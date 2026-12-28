"""Mobile workspace. No internal session survives the handover to a customer."""
from contextlib import closing
from html import escape
import json
import math
import re
import secrets
import time
from urllib.parse import parse_qs, urlsplit

import workhub_product_search as catalog
import workhub_mobile_sales as sales

SHOW = "/api/mobile/showcase"
SHOW_SECONDS = 30 * 60
DELIVERIES = ("개별", "카톤", "제외")
VAT = ("포함", "별도", "면세", "")
PHONE = re.compile(r"Android|iPhone|iPod|iPad|Windows Phone|Mobile", re.I)


def init(db):
    sales.init(db)
    db.execute("""CREATE TABLE IF NOT EXISTS mobile_vendor_details (
        vendor_type TEXT NOT NULL, vendor_name TEXT NOT NULL, person TEXT NOT NULL,
        phone TEXT NOT NULL, PRIMARY KEY (vendor_type,vendor_name))""")
    db.execute("""CREATE TRIGGER IF NOT EXISTS delete_mobile_contact AFTER DELETE ON vendor_contacts
                  BEGIN DELETE FROM mobile_vendor_details WHERE vendor_type=OLD.vendor_type
                    AND vendor_name=OLD.vendor_name; END""")
    db.execute("""CREATE TABLE IF NOT EXISTS mobile_sales_drafts (
        user_id INTEGER PRIMARY KEY, payload TEXT NOT NULL, saved_at TEXT NOT NULL)""")
    db.execute("""CREATE TABLE IF NOT EXISTS mobile_showcases (
        digest TEXT PRIMARY KEY, payload TEXT NOT NULL, expires REAL NOT NULL)""")


def is_mobile(path, headers):
    params = parse_qs(urlsplit(path).query)
    if params.get("view", [""])[0] not in ("", "productSearch", "proposalRequest"):
        return False
    layout = params.get("layout", [""])[0]
    if layout in ("pc", "mobile"):
        return layout == "mobile"
    return bool(headers.get("Sec-CH-UA-Mobile") == "?1" or PHONE.search(headers.get("User-Agent", "")))


def home(root, user, mail, erp=False):
    page = (root / "mobile" / "index.html").read_text(encoding="utf-8")
    return (page.replace("__CONTACTS__", "yes" if mail else "no")
            .replace("<!-- ERP -->", '<a class="contact-link" href="/erp?mobile=1"><svg><use href="#box"/></svg>'
                     '<span>소일브릿지 ERP<small>재고 · 홀딩 · 거래처원장 · 입출금 장부</small></span>'
                     '<svg><use href="#next"/></svg></a>' if erp else "")
            .replace("__UID__", str(int(user["id"])))
            .replace("__NAME__", escape(user.get("display_name") or user["username"]))).encode()


def contacts(db):
    return [dict(row) for row in db.execute("""
        SELECT c.vendor_type, c.vendor_name, c.email, coalesce(d.person,'') AS person,
               coalesce(d.phone,'') AS phone
          FROM vendor_contacts c LEFT JOIN mobile_vendor_details d USING (vendor_type,vendor_name)
         ORDER BY c.vendor_name COLLATE NOCASE, c.vendor_type""")]


def save_contact(db, payload, now):
    typ, name, email, person, phone = (
        str(payload.get(key, "")).strip() for key in ("vendor_type","vendor_name","email","person","phone"))
    if typ not in ("purchase", "sales") or not 1 <= len(name) <= 160 or len(person) > 80:
        raise ValueError("업체명, 구분과 담당자를 확인해 주세요.")
    if (len(email) > 254 or not re.fullmatch(r"[^@\s,;?&#]+@[^@\s,;?&#]+\.[^@\s,;?&#]+", email)):
        raise ValueError("거래처 이메일 주소를 확인해 주세요.")
    if phone and (not re.fullmatch(r"\+?[0-9() -]{7,26}", phone)
                  or not 7 <= len(re.sub(r"\D", "", phone)) <= 15):
        raise ValueError("전화번호를 확인해 주세요.")
    with db:
        db.execute("BEGIN IMMEDIATE")
        current = next((c for c in contacts(db) if c["vendor_type"] == typ and c["vendor_name"] == name), None)
        if current != payload.get("original"):
            return False
        if not current or current["email"] != email:
            db.execute("""INSERT INTO vendor_contacts(vendor_type,vendor_name,email,created_at,updated_at)
                          VALUES(?,?,?,?,?) ON CONFLICT(vendor_type,vendor_name)
                          DO UPDATE SET email=excluded.email, updated_at=excluded.updated_at""",
                       (typ, name, email, now, now))
        db.execute("""INSERT INTO mobile_vendor_details VALUES(?,?,?,?) ON CONFLICT(vendor_type,vendor_name)
                      DO UPDATE SET person=excluded.person,phone=excluded.phone""", (typ, name, person, phone))
    return True


def terms(item):
    amount = item.get("amount")
    delivery, vat = item.get("delivery"), item.get("vat", "")
    if (type(amount) is not int or not 0 < amount <= 10**12 or delivery not in DELIVERIES or vat not in VAT):
        raise ValueError("상품별 제안가와 배송 조건을 확인해 주세요.")
    return dict(amount=amount, delivery=delivery, vat=vat)


def draft(data):
    codes, tier, basis = data.get("codes"), data.get("tier"), data.get("marginBasis")
    delivery = data.get("delivery")
    if (not isinstance(codes, list) or not 1 <= len(codes) <= 500
            or any(not isinstance(c, str) or not 1 <= len(c) <= 40 for c in codes)
            or type(tier) not in (int, float) or not math.isfinite(tier) or not 0 <= tier <= 100
            or basis not in (None, "cost", "sale") or (basis == "sale" and tier >= 100)
            or (not basis and tier not in (10,15,20)) or delivery not in DELIVERIES):
        raise ValueError("제안 상품 1~500개와 마진율, 배송 조건을 확인해 주세요.")
    deals = data.get("negotiated", {})
    return dict(codes=list(dict.fromkeys(codes)), tier=tier, marginBasis=basis, delivery=delivery,
                negotiated={c: terms(deals[c]) for c in codes if c in deals})


def build_showcase(app, items, *, link=False, details=False):
    if not isinstance(items, list) or not 1 <= len(items) <= 50:
        raise ValueError("보여줄 상품을 1~50개 선택해 주세요.")
    updates = catalog.store(app.DB_PATH).latest()
    result = []
    for item in items:
        if not isinstance(item, dict):
            raise ValueError("선택한 상품을 확인해 주세요.")
        quote = terms(item)
        row = catalog.load_item(app.CONFIG_DIR, item.get("code"))
        if not row:
            raise ValueError("상품을 다시 검색해 주세요.")
        row = catalog.effective(row, *updates.get(row["code"], (0, {})))
        # No supplier identifiers, editing notes, cost basis, links, or arbitrary client copy.
        private = catalog.cost_key(row.get("purchaseSupplier"))
        def public(key):
            value = re.sub(r"※[^※\n]*※", "", str(row.get(key) or "")).strip()
            if (private and private in catalog.cost_key(value)) or re.search(
                    r"원가|(?<![0-9])매입|마진|수입가|공급가|공급처|구매처|네고|운임|사입|https?://|@|[0-9,]+\s*원\b", value, re.I):
                return ""
            return value[:1200]
        name = public("name")
        if not name:
            raise ValueError("내부 정보가 포함된 상품명을 확인해 주세요.")
        entry = dict(**quote, name=name, model=public("model"), composition=public("composition"))
        if link:
            entry.update(sales.approved_media(row, details))
        else:
            entry.update(code=row["code"], photo=catalog.main_sources(row))
        result.append(entry)
    return result


def guest_request(h, app, end=False):
    digest = app.token_digest(h.cookie_value("workhub_show"))
    with closing(app.connect_db()) as db, db:
        if end:
            db.execute("DELETE FROM mobile_showcases WHERE digest=?", (digest,))
            h.send_json({"ended": True})
            return
        row = db.execute("SELECT payload, expires FROM mobile_showcases WHERE digest=? AND expires>?",
                         (digest, time.time())).fetchone()
    if not row:
        h.send_json({"error": "거래처 화면이 종료되었습니다."}, 401)
        return
    items = json.loads(row[0])
    if h.path == SHOW:
        for i, item in enumerate(items):
            del item["code"]
            item["photo"] = f"{SHOW}/photo/{i}"
        h.send_json({"items": items, "remaining":max(0,int(row[1]-time.time()))})
        return
    match = re.fullmatch(SHOW + r"/photo/([0-9]{1,2})", h.path)
    if match and int(match[1]) < len(items):
        item = items[int(match[1])]
        # Only use the sources approved at handoff. Older sessions stored one photo.
        sources = item.get("photo")
        if isinstance(sources, str):
            sources = [sources]
        asset = next(catalog.cover_assets(app.CONFIG_DIR, app.DB_PATH, {"mainFiles": sources}), None)
        if asset and asset[0] in ("image/jpeg","image/png","image/gif","image/webp"):
            h.send_bytes(asset[1], asset[0])
            return
    h.send_error(404)


def start_showcase(h, app, data):
    rows = build_showcase(app, data.get("items"))
    token = secrets.token_urlsafe(32)
    with closing(app.connect_db()) as db, db:
        db.execute("DELETE FROM mobile_showcases WHERE expires<=? OR digest=?",
                   (time.time(), app.token_digest(h.cookie_value("workhub_show"))))
        if db.execute("DELETE FROM login_sessions WHERE token_hash=?",
                      (app.token_digest(h.cookie_value(app.SESSION_COOKIE_NAME)),)).rowcount != 1:
            raise PermissionError("다시 로그인해 주세요.")
        db.execute("INSERT INTO mobile_showcases VALUES(?,?,?)",
                   (app.token_digest(token), json.dumps(rows), time.time()+SHOW_SECONDS))
    h.send_response(200)
    h.clear_session_cookie()
    secure = "; Secure" if h.is_secure_request() else ""
    h.send_header("Set-Cookie", f"workhub_show={token}; Path={SHOW}; Max-Age={SHOW_SECONDS}; HttpOnly; SameSite=Strict{secure}")
    h.send_header("Cache-Control", "no-store")
    h.send_header("Content-Length", "0")
    h.end_headers()


def mobile_api(h, app, user, post=False):
    if post:
        origin = h.headers.get("Origin")
        if (h.headers.get("X-Workhub-Mobile") != "1" or
                (origin and urlsplit(origin).netloc != h.headers.get("Host"))):
            raise PermissionError("허용되지 않은 요청입니다.")
        length = int(h.headers.get("Content-Length", "0"))
        if not 0 < length <= 131072:
            raise ValueError("요청 크기를 확인해 주세요.")
        data = json.loads(h.rfile.read(length))
        if not isinstance(data, dict):
            raise ValueError("요청을 확인해 주세요.")
        if h.path == SHOW + "/end":
            return guest_request(h, app, end=True)
    elif h.path.startswith("/api/mobile/view/"):
        return sales.view(h, app)
    elif h.path == SHOW or h.path.startswith(SHOW+"/photo/"):
        return guest_request(h, app)
    if not user:
        return h.send_json({"error":"로그인이 필요합니다."},401)
    if h.path == "/api/mobile/contacts":
        if not h.require_permission(user, "mail_send", "거래처 관리"):
            return
        with closing(app.connect_db()) as db:
            if post and not save_contact(db, data, app.now_text()):
                return h.send_json({"error":"이미 등록됐거나 수정된 거래처입니다. 새로고침 후 다시 확인해 주세요."},409)
            return h.send_json({"contacts":contacts(db)})
    if not h.require_permission(user, "catalog_manage", "상품 검색"):
        return
    path = urlsplit(h.path)
    if path.path in ("/api/mobile/library", "/api/mobile/stock"):
        with closing(app.connect_db()) as db, db:
            if path.path.endswith("/library"):
                reply = sales.library(app, db, user["id"], data if post else None)
            else:
                try:
                    reply = sales.stock(app, db, user, data if post else None, path.query)
                except ValueError as error:
                    return h.send_json({"error": str(error)}, 400)
        return h.send_json(reply)
    if h.path == "/api/mobile/offers":
        return sales.offers(h, app, user, data if post else None, build_showcase)
    if h.path == SHOW and post:
        return start_showcase(h, app, data)
    if h.path == "/api/mobile/draft":
        with closing(app.connect_db()) as db, db:
            if post:
                db.execute("INSERT OR REPLACE INTO mobile_sales_drafts VALUES (?,?,?)",
                           (user["id"], json.dumps(draft(data)), app.now_text()))
            row = db.execute("SELECT payload, saved_at FROM mobile_sales_drafts WHERE user_id=?", (user["id"],)).fetchone()
            return h.send_json({"draft":json.loads(row[0]) if row else None, "saved":row[1] if row else ""})
    h.send_error(404)
