"""Mobile sales workspace. All staff routes require catalog access."""
from contextlib import closing
import hashlib
import json
import re
import secrets
import time
from urllib.parse import parse_qs

import workhub_product_search as catalog

TTL = 7 * 86400
VIEW = re.compile(r"/api/mobile/view/([A-Za-z0-9_-]{43})(?:/(\d{1,2})/(main|detail)/(\d{1,2}))?")


def init(db):
    db.execute("""CREATE TABLE IF NOT EXISTS mobile_library (
        id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, kind TEXT NOT NULL,
        code TEXT NOT NULL, UNIQUE(user_id,kind,code))""")
    db.execute("""CREATE TABLE IF NOT EXISTS mobile_stock_log (
        id INTEGER PRIMARY KEY, code TEXT NOT NULL, qty INTEGER NOT NULL,
        note TEXT NOT NULL, author TEXT NOT NULL, user_id INTEGER NOT NULL, checked INTEGER NOT NULL)""")
    db.execute("CREATE INDEX IF NOT EXISTS mobile_stock_latest ON mobile_stock_log(code,id DESC)")
    # Imported confirmations can be date-only or a status with no physical count.
    # They never borrow a user identity or change the staff write contract.
    db.execute("""CREATE TABLE IF NOT EXISTS supplier_stock_log (
        id INTEGER PRIMARY KEY, event_key TEXT NOT NULL UNIQUE, code TEXT NOT NULL,
        qty INTEGER CHECK(qty IS NULL OR qty>=0), label TEXT NOT NULL, note TEXT NOT NULL,
        author TEXT NOT NULL, checked INTEGER NOT NULL, date_only INTEGER NOT NULL,
        supplier TEXT NOT NULL, product TEXT NOT NULL, model TEXT NOT NULL,
        CHECK(qty IS NOT NULL OR length(label)>0))""")
    db.execute("CREATE INDEX IF NOT EXISTS supplier_stock_latest ON supplier_stock_log(code,checked DESC,id DESC)")
    db.execute("""CREATE TABLE IF NOT EXISTS mobile_offers (
        id INTEGER PRIMARY KEY AUTOINCREMENT, digest TEXT NOT NULL UNIQUE, user_id INTEGER NOT NULL,
        title TEXT NOT NULL, payload TEXT NOT NULL, expires INTEGER NOT NULL)""")
    db.execute("CREATE INDEX IF NOT EXISTS mobile_offers_expiry ON mobile_offers(expires)")
    db.execute("""CREATE TRIGGER IF NOT EXISTS mobile_sales_cleanup AFTER DELETE ON users BEGIN
        DELETE FROM mobile_library WHERE user_id=OLD.id;
        DELETE FROM mobile_offers WHERE user_id=OLD.id;
        END""")


def known(app, codes):
    if not isinstance(codes, list) or len(codes) > 500 or any(
            not isinstance(c, str) or not 1 <= len(c) <= 40 for c in codes):
        raise ValueError("상품 코드를 확인해 주세요.")
    with catalog.open_readonly(app.CONFIG_DIR / catalog.DATABASE_NAME) as db:
        return {row[0] for row in db.execute(
            "SELECT code FROM products WHERE code IN (" + ",".join("?" for _ in codes) + ")", codes)}


def library(app, db, uid, data):
    if data is not None:
        action, code = data.get("action"), data.get("code")
        add = "INSERT OR IGNORE INTO mobile_library(user_id,kind,code) VALUES (?,?,?)"
        if action == "import":
            for kind, limit in (("favorites",500),("recent",20)):
                codes = data.get(kind, [])
                valid = known(app, codes)
                db.executemany(add, [(uid, kind, c) for c in reversed(codes[:limit]) if c in valid])
        elif action == "clear":
            db.execute("DELETE FROM mobile_library WHERE user_id=? AND kind='recent'", (uid,))
        elif action in ("favorite", "recent") and known(app, [code]):
            if action == "favorite" and type(data.get("on")) is not bool:
                raise ValueError("즐겨찾기 상태를 확인해 주세요.")
            kind = "favorites" if action == "favorite" else "recent"
            db.execute("DELETE FROM mobile_library WHERE user_id=? AND kind=? AND code=?", (uid,kind,code))
            if action == "recent" or data["on"]:
                db.execute(add, (uid,kind,code))
        else:
            raise ValueError("상품을 다시 검색해 주세요.")
        db.execute("""DELETE FROM mobile_library WHERE id IN (
             SELECT id FROM mobile_library WHERE user_id=? AND kind='recent' ORDER BY id DESC LIMIT -1 OFFSET 20)""", (uid,))
    result = {"favorites":[], "recent":[]}
    for kind, code in db.execute("SELECT kind,code FROM mobile_library WHERE user_id=? ORDER BY id DESC", (uid,)):
        result[kind].append(code)
    return result


def stock(app, db, user, data, query):
    params = parse_qs(query, keep_blank_values=True)
    # Negative IDs keep supplier and employee events distinct. Prefer the staff
    # record at equal timestamps, then the newest row within each source.
    feed = """SELECT id,code,qty,note,author,checked,'' label,0 dateOnly,
                     '' supplier,'' product,'' model FROM mobile_stock_log
              UNION ALL SELECT -id,code,qty,note,author,checked,label,date_only,
                     supplier,product,model FROM supplier_stock_log"""
    order = "checked DESC,(id>0) DESC,abs(id) DESC"
    if data is None and "latest" in params:
        # Limit both sides of the union to visible products.
        codes = list(dict.fromkeys(params.get("code", [])))
        if not 1 <= len(codes) <= 25 or any(not 1 <= len(c) <= 40 for c in codes):
            raise ValueError("상품 코드를 확인해 주세요.")
        marks = ",".join("?" for _ in codes)
        rows = db.execute(f"SELECT * FROM ({feed}) WHERE code IN ({marks}) ORDER BY {order}", codes)
        latest = {}
        for row in rows:
            latest.setdefault(row["code"], dict(row))
        return {"records": list(latest.values())}
    code = params.get("code", [""])[0]
    if data is not None:
        code, qty, note = data.get("code"), data.get("qty"), data.get("note","")
        if not known(app, [code]) or type(qty) is not int or not 0 <= qty <= 99999999:
            raise ValueError("상품과 재고 수량을 확인해 주세요.")
        if not isinstance(note, str) or len(note)>300:
            raise ValueError("메모는 300자 이내로 적어 주세요.")
        db.execute("INSERT INTO mobile_stock_log(code,qty,note,author,user_id,checked) VALUES (?,?,?,?,?,?)",
                   (code, qty, note.strip(), user.get("display_name") or user["username"], user["id"], int(time.time())))
    sql = f"SELECT * FROM ({feed})" + (" WHERE code=?" if code else "")
    if data is None and "history" in params:
        sql += f" ORDER BY {order}"
    else:
        sql += f" ORDER BY {order} LIMIT 50"
    rows = db.execute(sql, (code,) if code else ())
    return {"records":[dict(row) for row in rows]}


supported = catalog.supported_image


def approved_media(row, include_details):
    primary = catalog.main_sources(row)
    main = next((x for x in primary if supported(x)), None)
    files = row.get("detailFiles") or []
    # Never publish only some pages of a multi-part sheet.
    detail = files if include_details and len(files)<=99 and all(map(supported,files)) else []
    return {"main":[main] if main else [], "detail":detail}


def projection(rows):
    # Explicit allow-list, shared by authenticated preview and customer rendering.
    return [{**{k:r[k] for k in ("name","model","composition","delivery","vat","amount")},
             "photo":bool(r["main"]), "details":len(r["detail"])} for r in rows]


def offers(h, app, user, data, build):
    uid = user["id"]
    with closing(app.connect_db()) as db, db:
        if data is None:
            rows = db.execute("""SELECT id,title,expires FROM mobile_offers WHERE user_id=?
                AND expires>? ORDER BY id DESC""", (uid,time.time()))
            return h.send_json({"links":[dict(row) for row in rows]})
        action = data.get("action")
        if action == "revoke" and type(data.get("id")) is int:
            removed = db.execute("DELETE FROM mobile_offers WHERE user_id=? AND id=?", (uid,data["id"]))
            db.commit()
            return h.send_json({"removed":bool(removed.rowcount)}, 200 if removed.rowcount else 404)
    if action not in ("preview","create") or type(data.get("details")) is not bool:
        raise ValueError("공유 조건을 확인해 주세요.")
    rows = build(app, data.get("items"), link=True, details=data["details"])
    payload = json.dumps(rows,ensure_ascii=False,separators=(",",":"))
    version = hashlib.sha256(payload.encode()).hexdigest()
    if action == "preview":
        # Only signed-in staff receive the catalog references for the image preview.
        return h.send_json({"items":projection(rows), "version":version,
                            "covers":[r["main"][0] if r["main"] else "" for r in rows]})
    if version != data.get("version"):
        return h.send_json({"error":"상품이 변경됐습니다. 미리보기를 다시 열어 주세요."},409)
    token = secrets.token_urlsafe(32)
    expires = int(time.time()) + TTL
    title = rows[0]["name"] + (f" 외 {len(rows)-1}개" if len(rows)>1 else "")
    with closing(app.connect_db()) as db, db:
        db.execute("DELETE FROM mobile_offers WHERE expires<=?", (time.time(),))
        obj = db.execute("INSERT INTO mobile_offers(digest,user_id,title,payload,expires) VALUES (?,?,?,?,?)",
                         (app.token_digest(token),uid,title,payload,expires))
    h.send_json({"id":obj.lastrowid,"token":token,"expires":expires})


def view(h, app):
    """Public capability grants access only to this snapshot and its approved images."""
    match = VIEW.fullmatch(h.path)
    if not match:
        return h.send_json({"error":"유효하지 않은 주소입니다."},404)
    token, pos, kind, number = match.groups()
    with closing(app.connect_db()) as db:
        record = db.execute("""SELECT payload, expires FROM mobile_offers
            WHERE digest=? AND expires>?""",(app.token_digest(token),time.time())).fetchone()
    if not record:
        return h.send_json({"error":"만료되었거나 공유가 종료된 제안입니다."},404)
    rows = json.loads(record[0])
    if pos is None:
        return h.send_json({"items":projection(rows),"expires":record[1]})
    if int(pos) < len(rows):
        row = rows[int(pos)]
        if int(number) < len(row[kind]):
            src = row[kind][int(number)]
            # Use the frozen source, never resolve a replacement at the same index.
            if catalog.IMAGE_ROUTE.fullmatch(src):
                asset = catalog.image(app.CONFIG_DIR,app.DB_PATH,src.removesuffix("/thumb"))
                if asset and asset[0] in ("image/jpeg","image/png","image/webp","image/gif"):
                    return h.send_bytes(asset[1],asset[0])
            else:
                blob = catalog.download_remote_image(src,max_bytes=32*1024*1024,timeout=30,allow_redirects=True)
                if blob:
                    for signature,mime in ((b"\xff\xd8\xff","image/jpeg"),(b"\x89PNG\r\n\x1a\n","image/png"),
                                           (b"GIF87a","image/gif"),(b"GIF89a","image/gif")):
                        if blob.startswith(signature):
                            return h.send_bytes(blob,mime)
                    if blob.startswith(b"RIFF") and blob[8:12] == b"WEBP":
                        return h.send_bytes(blob,"image/webp")
    h.send_json({"error":"사진을 불러올 수 없습니다."},404)
