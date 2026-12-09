"""One-time, reconciled Workhub import for the 2026-11-08..12-08 Toss export."""
import argparse
from collections import Counter
from datetime import date, datetime
import json
import sqlite3
import sys


SELLER = "토스(도착보장)"
FIELDS = "주문일시 주문번호 주문상품번호 주문상태 택배사 송장번호 배송속성 상품명 옵션명 주문건수 물류사 구매자명 수령인명 배송지 주문요청사항 취소일시 주문금액".split() + ["구매자 연락처", "수령인 연락처"]


def extract(path):
    from openpyxl import load_workbook
    book = load_workbook(path, read_only=True, data_only=True)
    rows = iter(book["주문내역"].values)
    header = next(row for row in rows if "주문상품번호" in row)
    assert set(FIELDS) <= set(header)
    result = []
    for row in rows:
        r = dict(zip(header, row))
        if r["배송속성"] != "도착보장" or r["주문상태"] == "결제취소":
            continue
        result.append({k: r[k] for k in FIELDS})
    book.close()
    return result


def totals(rows):
    daily = Counter()
    units = Counter()
    held = []
    ids = set()
    for r in rows:
        key = r["주문상품번호"]
        assert key and r["주문번호"] and key not in ids
        ids.add(key)
        day = date.fromisoformat(str(r["주문일시"])[:10]).isoformat()
        amount = int(r["주문금액"])
        if r["취소일시"]:
            held.append(amount)
        else:
            daily[day] += amount
            units[day] += int(r["주문건수"])
    assert (len(ids), len(held), sum(held), len(daily), sum(daily.values())) == (3738, 5, 83340, 31, 50866010)
    return daily, units


def apply(db, rows):
    daily, units = totals(rows)
    c = sqlite3.connect(db, timeout=30)
    with c:
        c.execute("BEGIN IMMEDIATE")
        c.execute("""CREATE TABLE IF NOT EXISTS toss_arrival_orders (
            order_item_id TEXT PRIMARY KEY, order_id TEXT NOT NULL, order_day TEXT NOT NULL,
            sales_hold INTEGER NOT NULL, order_amount INTEGER NOT NULL, details_json TEXT NOT NULL)""")
        for day in daily:
            if c.execute("SELECT 1 FROM sales_report_seller_rows WHERE seller_name=? AND report_date=?", (SELLER, day)).fetchone():
                raise ValueError("Existing seller/date: " + day)
        c.executemany("INSERT INTO toss_arrival_orders VALUES (?,?,?,?,?,?)", [
            (str(r["주문상품번호"]), str(r["주문번호"]), str(r["주문일시"])[:10], int(bool(r["취소일시"])),
             int(r["주문금액"]), json.dumps(r, ensure_ascii=False)) for r in rows])
        for day, amount in sorted(daily.items()):
            upload = c.execute("""INSERT INTO sales_report_uploads
                (stored_name, original_name, uploaded_at, report_type, report_date, period, source_kind)
                VALUES (?,?,?,?,?,?,?)""", ("toss_arrival_initial_" + day, SELLER + " " + day,
                datetime.now().isoformat(" ", timespec="seconds"), "arrival_sale", day, day[:7], "toss_arrival"))
            c.execute("""INSERT INTO sales_report_seller_rows
                (period,report_date,file_id,seller_name,quantity,sales_amount,sales_total,
                profit_quantity_sales,profit_sales_amount) VALUES (?,?,?,?,?,?,?,?,?)""",
                (day[:7], day, upload.lastrowid, SELLER, units[day], amount, amount, units[day], amount))
        actual = dict(c.execute("""SELECT order_day,SUM(order_amount) FROM toss_arrival_orders
            WHERE sales_hold=0 GROUP BY order_day"""))
        assert actual == dict(daily)
    c.close()
    with sqlite3.connect(db) as check:
        assert dict(check.execute("""SELECT report_date,SUM(sales_amount) FROM sales_report_seller_rows
            WHERE seller_name=? AND report_date BETWEEN ? AND ? GROUP BY report_date""",
            (SELLER, min(daily), max(daily)))) == dict(daily)
        print(check.execute("SELECT sales_hold,COUNT(*),SUM(order_amount) FROM toss_arrival_orders GROUP BY sales_hold").fetchall())


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--extract")
    group.add_argument("--apply-db")
    args = parser.parse_args()
    if args.extract:
        records = extract(args.extract)
        totals(records)
        json.dump(records, sys.stdout, default=str)
    else:
        apply(args.apply_db, json.load(sys.stdin))
