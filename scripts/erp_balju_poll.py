"""Baljumoa read-only mirror. No ERP DSN, login DB or order mutation endpoints."""
from datetime import datetime, timedelta, timezone
import http.client
import json
import os
from pathlib import Path
import time
from urllib.parse import urlencode

KST = timezone(timedelta(hours=9))
FEED = Path("/feed/orders.json")
STATES = {"00": "신규", "02": "발주서", "01": "송장", "05": "회신",
          "03": "취소", "10": "보류", "99": "휴지통"}


def request_page(creds, date, token):
    params = {"upload_date": date}
    if token:
        params["nextToken"] = token
    conn = http.client.HTTPSConnection("openapi.baljumoa.com", timeout=20)
    try:
        conn.request("GET", "/v1/orders/list?" + urlencode(params),
                     headers={"X-API-ID": creds["id"], "X-API-KEY": creds["key"]})
        response = conn.getresponse()
        if response.status != 200:
            raise ValueError("HTTP")
        return json.loads(response.read(16 * 1024 * 1024))
    finally:
        conn.close()


def calendar_day(value):
    if not isinstance(value, str):
        return None
    for fmt in ("%Y-%m-%d", "%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S"):
        try:
            return datetime.strptime(value.strip(), fmt).date().isoformat()
        except ValueError:
            continue
    return None


def invoice_present(row):
    # Retain only presence, never carrier, tracking number or recipient details.
    keys = ("delivery_num", "delivery_num_add")
    if any(isinstance(row.get(k), str) and row[k].strip() not in ("", "0") for k in keys):
        return True
    if "delivery_num" in row and all(row.get(k) is None or isinstance(row.get(k), str) for k in keys):
        return False
    return None


def candidate(row, date):
    if row["upload_date"] != date or not row.get("order_num_id") or not row.get("order_num"):
        raise ValueError("Unexpected order identity or day")
    state = str(row["order_state"])
    qty = int(row["qty"])
    # Strict allowlist. No recipient, phone, address, payment or free-text memo fields.
    result = {k: str(row.get(k) if row.get(k) is not None else "")[:180] for k in (
        "order_num_id", "order_num", "mg_code", "mg_name", "opt_code", "opt_name",
        "seller_idx", "supply_idx")}
    result.update(day=date, qty=qty, state=STATES.get(state, "상태 확인"),
                  eligible=state in ("00", "01", "02", "05") and qty > 0,
                  matched=row.get("matchingYN") == "Y" and bool(result["mg_code"]))
    def flag(key):
        raw = row.get(key)
        return True if raw == "Y" else False if raw == "N" else None

    # These are different events. None of them establishes the physical shipping date.
    result.update(ordered=calendar_day(row.get("order_date")), hasInvoice=invoice_present(row),
                  invoiceChanged=calendar_day(row.get("delivery_num_updatedate")),
                  special=flag("specialPriceAppliedYN"),
                  sellerSettled=flag("account_yn_seller"), supplierSettled=flag("account_yn_supply"),
                  sellerDate=calendar_day(row.get("account_date_seller")),
                  supplierDate=calendar_day(row.get("account_date_supply")))
    for key in ("saleAmt", "saleSupplyAmt", "supplyAmt"):
        # Missing/zero amounts must not appear as confirmed free sales.
        value = str(row.get(key, ""))
        result[key] = int(value) if value.isdecimal() and 0 < int(value) <= 10**15 else None
    return result


def collect(creds, today, fetch=request_page):
    rows = {}
    for day in (today, today - timedelta(days=1)):
        date = day.isoformat()
        token = ""
        seen = set()
        while True:
            if token in seen or len(seen) >= 100:
                raise ValueError("Pagination error")
            seen.add(token)
            page = fetch(creds, date, token)
            if page.get("code") != "OK" or not isinstance(page.get("data"), list):
                raise ValueError("Order list unavailable")
            for raw in page["data"]:
                item = candidate(raw, date)
                idx = item["order_num_id"]
                if rows.setdefault(idx, item) != item:
                    raise ValueError("Conflicting rows")
            if page.get("hasNext") is False:
                break
            token = page.get("nextToken")
            if page.get("hasNext") is not True or not isinstance(token, str) or not token:
                raise ValueError("Incomplete page")
    return list(rows.values())


def update(path, creds, fetch=request_page):
    now = datetime.now(KST)
    try:
        data = {"rows": collect(creds, now.date(), fetch), "success": now.isoformat(), "error": False}
    except Exception:
        # Never log API responses or headers. Retain the last complete snapshot.
        data = json.loads(path.read_bytes()) if path.exists() else {"rows": [], "success": None}
        data["error"] = True
    data["attempt"] = now.isoformat()
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    tmp.replace(path)
    print("poll", now.isoformat(), "failed" if data["error"] else "ok", len(data["rows"]), flush=True)


if __name__ == "__main__":
    os.umask(0o077)
    creds = json.loads(Path("/run/secrets/balju.json").read_bytes())

    def paced(*args):
        time.sleep(1.2)
        return request_page(*args)

    while True:
        update(FEED, creds, paced)
        time.sleep(300)
