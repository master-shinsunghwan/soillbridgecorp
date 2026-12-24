"""Company-scoped, live proposal catalogs. No Workhub session for a buyer."""
from contextlib import closing, suppress
from datetime import date, datetime, timedelta, timezone
from functools import lru_cache
import base64
import gzip
import hashlib
import unicodedata
from io import BytesIO
import json
import logging
import re
import secrets
import sqlite3
import time
from threading import BoundedSemaphore, Event, Lock, Thread
from urllib.parse import urlsplit

import workhub_product_search as search
import workhub_product_search_export as export

GRADES = {"S": 10, "A": 15, "B": 20}
KST = timezone(timedelta(hours=9))
COOKIE = "sb_catalog"
SHELL = search.HTML.parents[1] / "e-catalog" / "index.html"
SESSION = 7200
UNAVAILABLE = {"품절", "일시품절", "단종"}


def init(db):
    db.executescript("""
        CREATE TABLE IF NOT EXISTS ec_grants (
            id TEXT PRIMARY KEY, owner INTEGER NOT NULL, company TEXT NOT NULL,
            title TEXT NOT NULL, contact TEXT NOT NULL, phone TEXT NOT NULL,
            grades TEXT NOT NULL, scope TEXT NOT NULL, allowed TEXT NOT NULL,
            until_day TEXT NOT NULL, secret TEXT NOT NULL, created REAL NOT NULL,
            revoked REAL, revoked_by INTEGER, failures INTEGER DEFAULT 0, blocked REAL DEFAULT 0,
            last_open REAL, opens INTEGER DEFAULT 0,
            ppt_enabled INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS ec_contacts (
            name TEXT PRIMARY KEY, phone TEXT NOT NULL, chat TEXT NOT NULL DEFAULT '');
        CREATE TABLE IF NOT EXISTS ec_sessions (
            digest TEXT PRIMARY KEY, grant_id TEXT NOT NULL, expires REAL NOT NULL);
        CREATE INDEX IF NOT EXISTS ec_sessions_grant ON ec_sessions(grant_id);
        CREATE TABLE IF NOT EXISTS ec_channels (grant_id TEXT PRIMARY KEY, chat TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS ec_logos (grant_id TEXT PRIMARY KEY, png BLOB NOT NULL);
    """)
    columns = ("ppt_enabled", "version")
    def missing():
        return set(columns) - {row[1] for row in db.execute("PRAGMA table_info(ec_grants)")}
    if missing():
        with db:
            db.execute("BEGIN IMMEDIATE")
            for column in missing():
                db.execute(f"ALTER TABLE ec_grants ADD COLUMN {column} INTEGER NOT NULL DEFAULT 0")


class Denied(Exception):
    def __init__(self, status=403, message="유효한 열람 권한이 없습니다. 담당자에게 문의해 주세요."):
        self.status, self.message = status, message


def today():
    return datetime.now(KST).date()


def field(body, name, limit, required=True):
    val = body.get(name, "")
    if not isinstance(val, str) or len(val) > limit or (required and not val.strip()) or re.search(r"[\x00-\x1f]", val):
        raise ValueError("거래처, 제목, 담당자와 연락처를 확인해 주세요.")
    return val.strip()


def policies(app, db, user):
    admin = user["role"] == "admin"
    fields = """id,company,title,contact,phone,grades,scope,until_day AS untilDay,
                created,revoked,opens,last_open AS lastOpen,owner,allowed,ppt_enabled AS ppt,version,
                COALESCE((SELECT chat FROM ec_channels WHERE grant_id=ec_grants.id),'') AS chat"""
    rows = db.execute(f"SELECT {fields} FROM ec_grants WHERE owner=? OR ? ORDER BY created DESC",
                      (user["id"], admin))
    grants = []
    for row in rows:
        grant = dict(row)
        grant["allowed"] = json.loads(grant["allowed"])
        grant["ppt"] = bool(grant["ppt"])
        grants.append(grant)
    rows = search.items(app.CONFIG_DIR, app.DB_PATH)
    suppliers = sorted({p["purchaseSupplier"] for p in rows if p.get("purchaseSupplier")})
    approved = export._proposal_items(app.CONFIG_DIR, [p["code"] for p in rows])
    items = [dict(code=p["code"], buyerCode=buyer_code(p["code"]), name=p["name"], supplier=p.get("purchaseSupplier") or "",
                  prices=unit_prices(p, GRADES), photo=search.cover_path(p),
                  **shipping(p, approved.get(p["code"], {}))) for p in rows]
    contacts = [dict(r) for r in db.execute("SELECT name,phone,chat FROM ec_contacts ORDER BY rowid")]
    return dict(grants=grants, contacts=contacts, suppliers=suppliers, today=str(today()),
                contact=user.get("display_name") or "", items=items)


def logo_png(value):
    from PIL import Image, ImageOps
    if not isinstance(value, str) or len(value) > 2800000:
        raise ValueError("로고는 2MB 이하의 PNG 또는 JPG를 선택해 주세요.")
    try:
        with Image.open(BytesIO(base64.b64decode(value, validate=True))) as logo:
            if logo.format not in ("PNG", "JPEG") or logo.width * logo.height > 8000000:
                raise ValueError()
            logo.thumbnail((440, 120))
            out = BytesIO()
            image = ImageOps.exif_transpose(logo).convert("RGBA")
            image.info.clear()
            image.save(out, "PNG")
            return out.getvalue()
    except (ValueError, OSError, Image.DecompressionBombError):
        raise ValueError("로고 파일의 크기와 형식을 확인해 주세요.") from None


def expiry_day(body):
    until = body.get("untilDay", "")
    if not isinstance(until, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", until):
        raise ValueError("유효기간을 확인해 주세요.")
    if not today() <= date.fromisoformat(until) <= today() + timedelta(days=365):
        raise ValueError("유효기간은 오늘부터 365일 이내로 설정해 주세요.")
    return until


def policy(app, body, db, previous=None):
    chat = field(body, "chat", 160, False).rstrip("/")
    if chat and not re.fullmatch(r"https://(?:pf\.kakao\.com/[_A-Za-z0-9-]+(?:/chat)?|open\.kakao\.com/o/[A-Za-z0-9_-]+)", chat):
        raise ValueError("카카오톡 채널 또는 오픈채팅 주소를 확인해 주세요.")
    if chat.startswith("https://pf.kakao.com/") and not chat.endswith("/chat"):
        chat += "/chat"
    company = field(body, "company", 70)
    title = field(body, "title", 90)
    contact = field(body, "contact", 50)
    contacts = {r["name"]: r["phone"] for r in db.execute("SELECT name,phone FROM ec_contacts")}
    if contact in contacts:
        phone = contacts[contact]
    elif previous and contact == previous["contact"]:
        phone = previous["phone"]
    elif contacts:
        raise ValueError("목록에서 담당자를 선택해 주세요.")
    else:
        phone = field(body, "phone", 30, False)
    ppt = body.get("ppt", False)
    if type(ppt) is not bool:
        raise ValueError("PPT 다운로드 허용 여부를 확인해 주세요.")
    if phone and not re.fullmatch(r"[0-9+ ()-]{7,30}", phone):
        raise ValueError("연락처를 확인해 주세요.")
    grades = body.get("grades")
    if not isinstance(grades, str) or not re.fullmatch("S?A?B?", grades) or not grades:
        raise ValueError("허용할 단가를 선택해 주세요.")
    until = expiry_day(body)
    scope, allowed = body.get("scope"), body.get("allowed")
    if scope not in ("all", "selected", "suppliers") or not isinstance(allowed, list):
        raise ValueError("상품 범위를 지정해 주세요.")
    if (scope == "all") != (not allowed) or not all(isinstance(v, str) and v for v in allowed):
        raise ValueError("상품 또는 매입 업체를 선택해 주세요.")
    allowed = list(dict.fromkeys(allowed))
    items = search.load_items(app.CONFIG_DIR)
    key = "purchaseSupplier" if scope == "suppliers" else "code"
    if not items or set(allowed) - {p.get(key) for p in items}:
        raise ValueError("상품 목록이 변경됐습니다. 다시 선택해 주세요.")
    return dict(company=company, title=title, contact=contact, phone=phone, chat=chat, ppt_enabled=int(ppt),
                grades=grades, scope=scope, allowed=json.dumps(allowed), until_day=until)


def issue(app, db, user, body):
    grant = policy(app, body, db)
    ident, pin = secrets.token_hex(16), secrets.token_urlsafe(12)
    if grant["chat"]:
        db.execute("INSERT INTO ec_channels VALUES (?,?)", (ident, grant["chat"]))
    if body.get("logo"):
        db.execute("INSERT INTO ec_logos VALUES (?,?)", (ident, logo_png(body["logo"])))
    db.execute("""INSERT INTO ec_grants
        (id,owner,company,title,contact,phone,grades,scope,allowed,until_day,secret,created,ppt_enabled)
        VALUES (:id,:owner,:company,:title,:contact,:phone,:grades,:scope,:allowed,:until_day,:secret,:created,:ppt_enabled)""",
               dict(grant, id=ident, owner=user["id"], secret=app.password_hash(pin), created=time.time()))
    return {"id": ident, "pin": pin}


def extend_grant(app, db, user, body):
    ident = field(body, "id", 32)
    until = expiry_day(body)
    version = body.get("version")
    if type(version) is not int or not 0 <= version < 2**63:
        raise ValueError("발급 목록을 새로고침해 주세요.")
    with db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("""SELECT until_day,version FROM ec_grants
            WHERE id=? AND revoked IS NULL AND (owner=? OR ?)""",
                         (ident, user["id"], user["role"] == "admin")).fetchone()
        if not row:
            raise Denied()
        if row["version"] != version:
            raise Denied(409, "발급 정보가 변경됐습니다. 목록을 다시 열어 주세요.")
        if until <= row["until_day"]:
            raise ValueError("기존 만료일보다 뒤의 날짜를 선택해 주세요.")
        # Extension never touches product scope, prices, credentials, downloads or owner.
        db.execute("UPDATE ec_grants SET until_day=?,version=version+1 WHERE id=?", (until, ident))
        db.execute("DELETE FROM ec_sessions WHERE grant_id=?", (ident,))
    wake_readers(ident)
    return {"ok": True, "untilDay": until}


def update_grant(app, db, user, body):
    ident = field(body, "id", 32)
    version = body.get("version")
    if type(version) is not int or not 0 <= version < 2**63 or "ppt" not in body:
        raise ValueError("발급 목록을 새로고침하고 다시 변경해 주세요.")
    row = db.execute("""SELECT company,title,contact,phone FROM ec_grants
        WHERE id=? AND revoked IS NULL AND (owner=? OR ?)""",
                     (ident, user["id"], user["role"] == "admin")).fetchone()
    if not row:
        raise Denied()
    channel = db.execute("SELECT chat FROM ec_channels WHERE grant_id=?", (ident,)).fetchone()
    values = dict(row)
    values["chat"] = channel[0] if channel and body.get("contact", row["contact"]) == row["contact"] else ""
    values.update(body)
    values.update(company=row["company"], title=row["title"])
    grant = policy(app, values, db, row)
    with db:
        changed = db.execute("""UPDATE ec_grants SET grades=:grades,scope=:scope,allowed=:allowed,
            contact=:contact,phone=:phone,until_day=:until_day,ppt_enabled=:ppt_enabled,version=version+1
            WHERE id=:id AND version=:version AND revoked IS NULL AND (owner=:owner OR :admin)""",
            dict(grant, id=ident, version=version, owner=user["id"], admin=user["role"] == "admin"))
        if not changed.rowcount:
            raise Denied(409, "발급 정보가 변경됐습니다. 목록을 다시 열어 확인해 주세요.")
        db.execute("DELETE FROM ec_channels WHERE grant_id=?", (ident,))
        if grant["chat"]:
            db.execute("INSERT INTO ec_channels VALUES (?,?)", (ident, grant["chat"]))
        db.execute("DELETE FROM ec_sessions WHERE grant_id=?", (ident,))
    wake_readers(ident)


def manage(h, app, db, path, body):
    user = h.current_user()
    if not user:
        raise Denied(401, "로그인이 필요합니다.")
    if not app.user_has_permission(user, "catalog_publish"):
        raise Denied(403, "사용자 관리에서 ‘전자카탈로그 발급’ 권한을 요청해 주세요.")
    init(db)
    if path == "/api/e-catalog/manage" and body is None:
        return send_catalog(h, policies(app, db, user))
    if path == "/api/e-catalog/preview" and body is not None:
        draft = policy(app, body, db)
        return send_catalog(h, catalog_data(app, draft))
    if path == "/api/e-catalog/image" and body is not None:
        # Only authenticated publishers choose the company for an unsaved preview.
        draft = {"scope": "all", "allowed": "[]", "company": field(body, "company", 70)}
        return send_image(h, picture(app, db, draft, body))
    if path == "/api/e-catalog/issue" and body is not None:
        with db:
            result = issue(app, db, user, body)
        return h.send_json(result)
    if path == "/api/e-catalog/extend" and body is not None:
        return h.send_json(extend_grant(app, db, user, body))
    if path == "/api/e-catalog/update" and body is not None:
        update_grant(app, db, user, body)
        return h.send_json({"ok": True})
    if path == "/api/e-catalog/revoke" and body is not None:
        ident = field(body, "id", 32)
        with db:
            changed = db.execute("""UPDATE ec_grants SET revoked=?, revoked_by=?,secret=''
                WHERE id=? AND revoked IS NULL AND (owner=? OR ?)""",
                                 (time.time(), user["id"], ident, user["id"], user["role"] == "admin"))
            if not changed.rowcount:
                raise Denied()
            db.execute("DELETE FROM ec_sessions WHERE grant_id=?", (ident,))
        wake_readers(ident)
        return h.send_json({"ok": True})
    raise Denied(404)


def current_grant(db, app, ident):
    if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='ec_grants'").fetchone():
        raise Denied()
    row = db.execute("""SELECT g.*, u.permissions, u.role FROM ec_grants g JOIN users u
        ON u.id=g.owner WHERE g.id=? AND u.active=1 AND g.revoked IS NULL AND g.until_day>=?""",
                     (ident, str(today()))).fetchone()
    if not row or not app.user_has_permission(dict(row), "catalog_publish"):
        raise Denied()
    return {"ppt_enabled": 0, "version": 0, **dict(row)}


def login(h, app, db, grant, body):
    now, ident = time.time(), grant["id"]
    if grant["blocked"] > now:
        raise Denied(429, "입력 오류가 누적되었습니다. 10분 뒤 다시 시도해 주세요.")
    pin = field(body, "pin", 64, False)
    if not app.verify_password(pin, grant["secret"]):
        with db:
            db.execute("""UPDATE ec_grants SET failures=(failures+1)%5,
                blocked=CASE WHEN failures>=4 THEN ? ELSE blocked END WHERE id=?""", (now + 600, ident))
        raise Denied(401, "열람 코드가 일치하지 않습니다.")
    token = secrets.token_urlsafe(32)
    with db:
        db.execute("BEGIN IMMEDIATE")
        latest = current_grant(db, app, ident)
        if latest["version"] != grant["version"] or latest["blocked"] > time.time():
            raise Denied(401, "열람 상태가 변경되었습니다. 다시 접속해 주세요.")
        db.execute("DELETE FROM ec_sessions WHERE expires<=?", (now,))
        db.execute("INSERT INTO ec_sessions VALUES (?,?,?)", (app.token_digest(token), ident, now + SESSION))
        db.execute("UPDATE ec_grants SET failures=0, blocked=0,last_open=?,opens=opens+1 WHERE id=?", (now, ident))
    h.send_response(204)
    secure = "; Secure" if h.is_secure_request() else ""
    h.send_header("Set-Cookie", f"{COOKIE}={token}; Path=/e-catalog/{ident}; Max-Age={SESSION}; HttpOnly; SameSite=Strict{secure}")
    h.send_header("Cache-Control", "no-store")
    h.end_headers()


def allowed_product(item, scope, allowed):
    if scope == "all":
        return True
    if scope == "selected":
        return item["code"] in allowed
    return scope == "suppliers" and item.get("purchaseSupplier") in allowed


def shipping(p, approved):
    single = None if p.get("individualBlocked") else p.get("individual")
    carton = None if p.get("cartonFallback") else p.get("carton")
    qty = p.get("qty")
    if type(qty) not in (int, float) or not 0 < qty <= 1000000 or int(qty) != qty:
        qty = None
    # Only explicitly stated bundle quantities and charges may be used.
    note = "\n".join(str(s or "") for s in
                     (p.get("stockLabel"), approved.get("shipping"), approved.get("terms")))
    bundle = None
    match = re.search(r"(?:2개\s*[~～]\s*카톤\s*(?:\(합포\)|까지)|합포·카톤배송비)\s*(무료|[\d,]+원)", note)
    if match and qty and qty > 1 and not p.get("cartonFallback") and not p.get("revision"):
        bundle = 0 if match[1] == "무료" else int(match[1][:-1].replace(",", ""))
    def fee(value):
        return value if export.number(value) and value >= 0 else None
    return {"single": fee(single), "singleBlocked": bool(p.get("individualBlocked")),
            "carton": fee(carton), "pack": qty, "bundle": bundle}


# This boundary is shared by the catalog, search, quotes, messages and both downloads.
_CORPORATE = re.compile(r"주식회사|유한회사|㈜|[（(]\s*주\s*[)）]", re.I)
_PRIVATE_LINE = re.compile(
    r"매입|공급처|공급사|공급업체|원가|마진|공급가|내부용|구입처|구매처|도매가|납품가|"
    r"수입(?:판매)?[처사원자]|판매(?:처|원|업체)|유통(?:원|사)|거래처명|사업자등록|"
    r"협력업체|담당자|연락처|문의처|고객센터|고객상담|제조(?:원|사|자)[:：]|"
    r"(?:https?|ftp|file):|[A-Z]:\\|\\\\|www\.|(?:[a-z0-9-]+\.)+(?:kr|com|net|org|co|io|shop)\b|"
    r"[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:^|[^\d])(?:0(?:1[016789]|2|[3-6]\d|70)[-().]?\d{3,4}[-.]?\d{4}|"
    r"1[568]\d{2}-\d{4})(?!\d)", re.I)


def safe_text(value, limit=3000):
    lines = export.clean_text(value, limit).splitlines()
    visible = []
    for line in lines:
        check = re.sub(r"(?<=\d)\s*매입(?![가-힣])", "", unicodedata.normalize("NFKC", line))
        compact = re.sub(r"[\s\u200b-\u200d\ufeff]", "", check)
        if not _PRIVATE_LINE.search(compact):
            visible.append(line)
    return "\n".join(visible).strip()


def vendor_key(value):
    value = _CORPORATE.sub("", unicodedata.normalize("NFKC", str(value or "")))
    return re.sub(r"[\W_]", "", value.casefold())


@lru_cache(maxsize=8)
def vendor_pattern(names):
    # Permit spacing, punctuation and zero-width separators in a company name.
    patterns = []
    for name in sorted(names, key=len, reverse=True):
        if not name:
            continue
        token = r"[\W_]*".join(map(re.escape, name))
        # Avoid removing a short brand inside an unrelated word.
        patterns.append(token if len(name) >= 3 else r"(?<![가-힣a-z0-9])"+token+r"(?![가-힣a-z0-9])")
    return re.compile("|".join(patterns), re.I) if patterns else None


def buyer_copy(product, supplier, names):
    # Discard contact lines even when they belong to a different vendor. Match the
    # actual item's supplier independently as well, including short names.
    pattern = vendor_pattern(names)
    own = vendor_key(supplier)
    for key in ("name", "brand", "model", "origin", "category", "sub", "spec", "features", "restriction"):
        text = product[key]
        if not text:
            continue
        lines = []
        for line in text.splitlines():
            normalized = unicodedata.normalize("NFKC", line)
            plain = _CORPORATE.sub("", normalized)
            if key == "origin" and "/" in plain and (pattern and pattern.search(plain) or _CORPORATE.search(normalized)):
                line = plain.rsplit("/", 1)[-1].strip()
                plain = line
            if pattern and pattern.search(plain):
                if key not in ("name", "restriction"):
                    continue
                line = pattern.sub("", plain)
                line = re.sub(r"\[\s*\]|\(\s*\)|【\s*】|『\s*』", "", line).strip(" ·,/-|")
            if own and own in vendor_key(line):
                continue
            if _CORPORATE.search(line) and key not in ("name", "brand"):
                continue
            if line.strip():
                lines.append(line)
        visible = "\n".join(lines).strip()
        if own and own in vendor_key(visible):
            visible = ""
        if key == "restriction" and visible != text:
            visible = " · ".join(filter(None, (visible, "판매·배송 조건은 담당자에게 확인해 주세요.")))
        product[key] = visible
    product["category"] = product["category"] or "기타"
    product["name"] = product["name"] or "상품 "+product["code"]
    return product


def buyer_code(code):
    # Keep ordinary Soilbridge codes. Vendor-coded references are for staff only.
    if "-" not in code or re.fullmatch(r"SB-\d+", code):
        return code
    return "SB-C"+hashlib.sha256(code.encode()).hexdigest()[:16].upper()


@lru_cache(maxsize=2)
def _references(path, modified, size):
    with search.open_readonly(path) as catalog:
        return {buyer_code(code): code for (code,) in catalog.execute("SELECT code FROM products")
                if "-" in code and not re.fullmatch(r"SB-\d+", code)}


def product_key(config, code):
    if code.startswith("SB-C"):
        path = config / search.DATABASE_NAME
        stat = path.stat()
        return _references(path, stat.st_mtime_ns, stat.st_size).get(code)
    return code if code == buyer_code(code) else None


def unit_prices(p, grades):
    prices = {}
    for grade in grades:
        amount = export.unit_supply(p, GRADES[grade], "제외")
        prices[grade] = amount if export.number(amount) and amount > 0 else None
    return prices


def public_product(p, grades, facts, approved, names=()):
    tax = str(p.get("costBasis") or "")
    if "면세" in tax:
        tax = "면세"
    elif "부가세" in tax or "VAT" in tax.upper():
        tax = "부가세 별도" if "별도" in tax else "부가세 포함"
    elif p.get("ex") and (p.get("soilbridgeQuote") or {}).get("amount") is not None:
        tax = "부가세 포함"
    else:
        tax = "부가세 확인 필요"
    # Public option numbers are local to this grant. No internal grade is sent to the buyer.
    prices = {str(i): amount for i, amount in enumerate(unit_prices(p, grades).values(), 1)}
    category = p.get("category") or ["기타"]
    status = p.get("saleState") or "미확인"
    if status == "미확인":
        note = str(approved.get("note") or "")
        status = next((s for s in ("단종", "일시품절", "품절") if s in note), status)
    if status not in UNAVAILABLE | {"판매중"}:
        status = "미확인"
    restriction = safe_text(p.get("restriction"), 600)
    for part in re.split(r"\s+·\s+|\n", str(p.get("stockLabel") or "") + "\n" + str(approved.get("terms") or "")):
        if re.search("불가|금지|전용|제한|별도 문의|추가비용|합포 가능", part) and part not in restriction:
            restriction = " · ".join(filter(None, [restriction, safe_text(part, 220)]))
    product = dict(code=buyer_code(p["code"]), name=safe_text(p["name"], 500), model=safe_text(p.get("model"), 180),
                brand=safe_text(p.get("brand"), 120), category=safe_text(category[0], 80) or "기타",
                sub=safe_text(category[1], 80) if len(category) > 1 else "",
                origin=safe_text(p.get("origin") or facts.get("origin"), 250),
                spec=safe_text(approved.get("spec") or p.get("composition") or facts.get("composition")),
                features=safe_text(approved.get("features") or p.get("description") or facts.get("description")),
                prices=prices, tax=tax, status=status, restriction=restriction,
                photo=bool(search.main_sources(p)),
                details=len(p.get("detailFiles") or []), **shipping(p, approved))
    return buyer_copy(product, p.get("purchaseSupplier"), names)


def held_details(config):
    """Server-only review list. Never change the staff product or its revisions."""
    try:
        review = json.loads((config / "e_catalog_held_details.json").read_text("utf-8"))
    except FileNotFoundError:
        return {}
    if not isinstance(review, dict) or not all(isinstance(v, list) for v in review.values()):
        raise ValueError("Invalid catalog image review list")
    return review


def buyer_record(item, review):
    blocked = review.get(item["code"])
    if not blocked:
        return item
    # Replacements at new URLs and restored internal media are available immediately.
    return {**item, "detailFiles": [src for src in item.get("detailFiles") or [] if src not in blocked]}


def products(app, grant, only=None):
    allowed = dict.fromkeys(json.loads(grant["allowed"]))
    inventory = search.items(app.CONFIG_DIR, app.DB_PATH)
    names = tuple(sorted({vendor_key(v) for v in {p.get("purchaseSupplier") for p in inventory} if v}))
    review = held_details(app.CONFIG_DIR)
    records = [buyer_record(p, review) for p in inventory
               if (only is None or buyer_code(p["code"]) in only) and allowed_product(p, grant["scope"], allowed)]
    if grant["scope"] == "selected":
        order = {code: n for n, code in enumerate(allowed)}
        records.sort(key=lambda p: order[p["code"]])
    codes = [p["code"] for p in records]
    facts = export.load_facts(app.CONFIG_DIR, codes)
    approved = export._proposal_items(app.CONFIG_DIR, codes)
    return [public_product(p, grant["grades"], facts.get(p["code"], {}), approved.get(p["code"], {}), names)
            for p in records]


def freight(row, method, qty):
    pack = row["pack"]
    if method == "개별":
        return None if row["single"] is None else row["single"] * qty
    if method == "카톤" and pack and qty % pack == 0 and row["carton"] is not None:
        return row["carton"] * (qty // pack)
    if method == "합포" and pack and 2 <= qty <= pack and row["bundle"] is not None:
        return row["bundle"]
    return None


def quotation(app, grant, body, details=None):
    grade = body.get("grade")
    if grade not in tuple(options(grant)):
        raise Denied()
    lines = body.get("lines")
    if not isinstance(lines, list) or not 1 <= len(lines) <= 10000:
        raise ValueError("견적 상품을 확인해 주세요.")
    wanted = {}
    for line in lines:
        if not isinstance(line, dict):
            raise ValueError("상품을 확인해 주세요.")
        code, qty, method = line.get("code"), line.get("qty"), line.get("method")
        if (not isinstance(code, str) or code in wanted or type(qty) is not int
                or not 1 <= qty <= 99999 or method not in ("개별", "카톤", "합포", "협의")):
            raise ValueError("상품, 수량, 배송 방식을 확인해 주세요.")
        wanted[code] = (qty, method)
    rows = {p["code"]: p for p in products(app, grant, wanted)}
    if rows.keys() != wanted.keys():
        raise Denied()
    if details is not None:
        details.update(rows)
    result, subtotal, charges = [], 0, 0
    for code, (qty, method) in wanted.items():
        p = rows[code]
        if p["status"] in UNAVAILABLE:
            raise ValueError(f'{p["name"]} 상품이 {p["status"]} 상태입니다. 목록을 새로고침해 주세요.')
        unit = p["prices"][grade]
        amount = unit * qty if unit is not None else None
        fee = freight(p, method, qty)
        result.append(dict(code=code, name=p["name"], model=p["model"], qty=qty, unit=unit, amount=amount,
                           method=method, fee=fee, tax=p["tax"], restriction=p["restriction"]))
        subtotal = None if subtotal is None or amount is None else subtotal + amount
        charges = None if charges is None or fee is None else charges + fee
    return dict(grade=grade, rows=result, subtotal=subtotal, charges=charges,
                total=None if subtotal is None or charges is None else subtotal + charges)


def proposal_photo(app, db, grant, code):
    # Only use the same watermarked copy that is visible on the product card.
    asset = picture(app, db, grant, {"code": code, "kind": "thumb"})
    if not asset:
        return None
    mime, raw = asset
    if mime in ("image/jpeg", "image/png"):
        return raw
    from PIL import Image
    with Image.open(BytesIO(raw)) as photo:
        out = BytesIO()
        photo.convert("RGB").save(out, "JPEG", quality=87)
        return out.getvalue()


_proposal_slots = BoundedSemaphore(2)


def proposal_document(app, db, grant, quote, details, extension, digest):
    from workhub_product_search_xlsx import build_xlsx
    from workhub_product_search_pptx import build_pptx

    def money(value):
        return f"{value:,}원" if value is not None else "확인 필요"

    notice = (f'{grant["company"]} 전용 · {grant["until_day"]}까지\n'
              f'{grant["contact"]}  {grant["phone"]}\n'
              f'상품 합계 {money(quote["subtotal"])}   /   예상 운임 {money(quote["charges"])}\n'
              f'예상 합계 {money(quote["total"])}\n'
              '별도 세액·추가 운임 미포함. 재고와 납기는 문의해 주세요.')
    sections = [(0, '(주)소일브릿지\n\n상품 제안서', notice)]
    rows = []
    for line in quote["rows"]:
        check_session(db, digest, grant["id"])
        code = line["code"]
        p = details[code]
        fees = [label+"  "+money(p[key]) for key, label in
                (("single", "개별배송비"), ("bundle", "합포배송비"), ("carton", "카톤배송비"))
                if p[key] is not None]
        unit = line["unit"]
        if isinstance(unit, float) and unit.is_integer():
            unit = int(unit)
        # Pass only public product copy and the one reviewed price into both templates.
        rows.append(dict(
            code=code, name=p["name"], model=p["model"], brand=p["brand"], origin=p["origin"],
            category=p["category"], tax=p["tax"], pack_qty=p["pack"], sections=sections,
            supply_price=unit, composition=p["spec"], description=p["features"],
            approved_spec=p["spec"] if p["spec"].startswith("＊") else "",
            approved_features=p["features"] if p["features"].startswith("■") else "",
            approved_shipping="\n\n".join(fees) or "확인 필요",
            shipping=f'배송비 별도 · {line["method"]} 예상 운임 {money(line["fee"])}',
            notes=f'{line["method"]} 배송 · 요청 {line["qty"]:,}개\n{p["restriction"]}'.strip(),
            request_qty=line["qty"], amount=line["amount"], freight=line["fee"],
            image=proposal_photo(app, db, grant, code) if p["photo"] else None))
    if extension == "pptx":
        return build_pptx(rows)
    return build_xlsx(rows, banner_path=app.CONFIG_DIR / "product_search_offer_banner.png", catalog=True)


@lru_cache(maxsize=256)
def card_photo(config, db_path, route):
    """Resize the original for a catalog card, not the small staff search icon."""
    from PIL import Image, ImageOps
    source = search.image(config, db_path, route)
    if not source:
        return None
    try:
        with Image.open(BytesIO(source[1])) as photo:
            if photo.width * photo.height > 24_000_000:
                return search.image(config, db_path, route + "/thumb")
            photo.thumbnail((560, 460))
            rgba = ImageOps.exif_transpose(photo).convert("RGBA")
            rgb = Image.new("RGB", rgba.size, "white")
            rgb.paste(rgba, mask=rgba.getchannel("A"))
            out = BytesIO()
            rgb.save(out, "JPEG", quality=86)
            return "image/jpeg", out.getvalue()
    except (Image.DecompressionBombError, OSError, ValueError):
        return search.image(config, db_path, route + "/thumb")


# A slow, approved source must not hold the browser request open for minutes.
# Jobs never receive cookies or buyer data. Only the source bytes are shared,
# in bounded memory, before watermarking and the final session check.
_DETAIL_PENDING = object()
_detail_lock = Lock()
_detail_jobs = {}
_detail_cache = {}
_DETAIL_BUDGET = 96 * 1024 * 1024
_DETAIL_WAIT = 6


def _fetch_detail(config, db_path, source, ready):
    asset = None
    try:
        asset = search.registered_image(config, db_path, {"detailFiles": [source]}, "detail", 0, timeout=125)
    except (OSError, ValueError):
        pass
    finally:
        with _detail_lock:
            _detail_jobs.pop(source, None)
            _detail_cache[source] = (time.monotonic() + (300 if asset else 3), asset)
            while (len(_detail_cache) > 96 or
                   sum(len(data[1]) for _, data in _detail_cache.values() if data) > _DETAIL_BUDGET):
                _detail_cache.pop(next(iter(_detail_cache)))
            ready.set()


def detail_asset(app, item, index):
    files = item.get("detailFiles") or []
    if index >= len(files) or not isinstance(files[index], str):
        return None
    source = files[index]
    if search.IMAGE_ROUTE.fullmatch(source):
        return search.registered_image(app.CONFIG_DIR, app.DB_PATH, item, "detail", index)
    with _detail_lock:
        now = time.monotonic()
        for key in [k for k, (until, _) in _detail_cache.items() if until <= now]:
            del _detail_cache[key]
        if source in _detail_cache:
            return _detail_cache[source][1]
        ready = _detail_jobs.get(source)
        if not ready:
            if len(_detail_jobs) >= 4:
                return _DETAIL_PENDING
            ready = _detail_jobs[source] = Event()
            try:
                Thread(target=_fetch_detail, args=(app.CONFIG_DIR, app.DB_PATH, source, ready),
                       daemon=True).start()
            except RuntimeError:
                _detail_jobs.pop(source, None)
                return None
    if not ready.wait(_DETAIL_WAIT):
        return _DETAIL_PENDING
    with _detail_lock:
        return _detail_cache.get(source, (0, _DETAIL_PENDING))[1]


def picture(app, db, grant, body):
    kind, index = body.get("kind"), body.get("index", 0)
    if kind not in ("thumb", "main", "detail") or type(index) is not int or not 0 <= index < 1000:
        return None
    code = product_key(app.CONFIG_DIR, field(body, "code", 40))
    if not code:
        return None
    # Resolve the product first. Clients cannot ask for arbitrary media IDs or URLs.
    with search.open_readonly(app.CONFIG_DIR / search.DATABASE_NAME) as catalog:
        record = catalog.execute("SELECT data FROM products WHERE code=?", (code,)).fetchone()
    if not record:
        return None
    item = json.loads(record[0])
    patch = None
    if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='product_search_revision'").fetchone():
        patch = db.execute("SELECT fields FROM product_search_revision WHERE item=? ORDER BY rev DESC LIMIT 1",
                           (code,)).fetchone()
    if patch:
        item = search.effective(item, 1, json.loads(patch[0]))
    if not allowed_product(item, grant["scope"], json.loads(grant["allowed"])):
        return None
    if kind == "detail":
        asset = detail_asset(app, buyer_record(item, held_details(app.CONFIG_DIR)), index)
        if asset is _DETAIL_PENDING:
            return asset
        return display_photo(asset, kind, grant["company"])
    if index != 0:
        return None
    sources = search.main_sources(item)
    if kind == "thumb" and sources and search.IMAGE_ROUTE.fullmatch(sources[0]):
        card = card_photo(app.CONFIG_DIR, app.DB_PATH, sources[0])
        if card:
            return display_photo(card, kind, grant["company"])
    for asset in search.cover_assets(app.CONFIG_DIR, app.DB_PATH, item):
        rendered = display_photo(asset, kind, grant["company"])
        if rendered:
            return rendered
    return None


def options(grant):
    return "123"[:len(grant["grades"])]


def option_label(grant, quote):
    return "공급 단가" if len(grant["grades"]) == 1 else f'단가 {quote["grade"]}'


def catalog_data(app, grant):
    result = {key: grant[key] for key in ("company", "title", "phone", "contact", "until_day")}
    result.update(options=options(grant), items=products(app, grant),
                  ppt=bool(grant.get("ppt_enabled")), version=grant.get("version", 0))
    return result


def send_image(h, image):
    if image is _DETAIL_PENDING:
        return h.send_json({"pending": True}, status=202)
    if not image or image[0] not in ("image/jpeg", "image/png", "image/webp", "image/gif"):
        raise Denied(404)
    return h.send_bytes(image[1], image[0])


def send_catalog(h, result):
    if "gzip" in h.headers.get("Accept-Encoding", ""):
        data = json.dumps(result, ensure_ascii=False, separators=(",", ":")).encode()
        return h.send_bytes(gzip.compress(data, compresslevel=3), "application/json; charset=utf-8", encoding="gzip")
    return h.send_json(result)


# Limit simultaneous full-resolution decodes. Keep the long side of detail pages readable.
_preview_slots = BoundedSemaphore(2)


_font_lock = Lock()


@lru_cache(maxsize=1)
def label_font():
    from PIL import ImageFont
    return ImageFont.truetype(str(SHELL.parents[1] / "product-search" / "pretendard.woff2"), 44)


@lru_cache(maxsize=96)
def company_label(company):
    """Small anti-aliased artwork keyed only by the issuing staff's company field."""
    from PIL import Image, ImageDraw
    name = " ".join(company.split())
    lines = [name[i:i + 24] for i in range(0, len(name), 24)]
    text = "\n".join(lines) + " 전용"
    with _font_lock:
        font = label_font()
        style = dict(font=font, spacing=9, align="right")
        box = ImageDraw.Draw(Image.new("L", (1, 1))).multiline_textbbox((0, 0), text, **style)
        # Right-aligned multiline bounds can be fractional on the server's FreeType build.
        label = Image.new("RGB", (int(box[2]-box[0])+5, int(box[3]-box[1])+5), "white")
        ImageDraw.Draw(label).multiline_text((2-box[0], 2-box[1]), text, fill="#858d81", **style)
    return label


def mark_frame(image, kind, company):
    """Extend a white edge so the company mark never covers a pixel of the product."""
    from PIL import Image
    width, height = image.size
    mark = company_label(company)
    tall = kind == "detail" and height > 2 * width
    size = {"thumb": .038, "main": .027, "detail": .019}[kind]
    scale = min(max(8, width * size) / 44, width * .86 / mark.width)
    label = mark.resize((max(1, round(mark.width * scale)), max(1, round(mark.height * scale))),
                        Image.Resampling.LANCZOS)
    pad = max(2, round(9 * scale))
    band = label.height + 2 * pad
    if tall:
        label = label.transpose(Image.Transpose.ROTATE_90)
        frame = Image.new("RGB", (width + band, height), "white")
        for start in range(width // 3, height - label.height, round(width * 1.35)):
            frame.paste(label, (width + pad, start))
    else:
        frame = Image.new("RGB", (width, height + band), "white")
        frame.paste(label, (max(0, width - label.width - 2 * pad), height + pad))
    if image.mode in ("RGBA", "LA") or "transparency" in image.info:
        rgba = image.convert("RGBA")
        frame.paste(rgba, (0, 0), rgba.getchannel("A"))
    else:
        frame.paste(image, (0, 0))
    return frame


def display_photo(asset, kind, company):
    """Render a fresh display copy for this buyer, including every animation frame."""
    from PIL import Image, ImageOps, ImageSequence
    if not asset:
        return None
    try:
        with _preview_slots, Image.open(BytesIO(asset[1])) as source:
            bounds = {"thumb": (560, 460), "main": (1800, 1800), "detail": (1600, 60000)}[kind]
            out = BytesIO()
            if getattr(source, "is_animated", False):
                # Bound memory across all frames, retaining timing and playback count.
                factor = min(1, bounds[0] / source.width, bounds[1] / source.height,
                             (24_000_000 / (source.width * source.height * source.n_frames)) ** .5)
                target = (max(1, int(source.width * factor)), max(1, int(source.height * factor)))
                frames, durations = [], []
                loop = source.info.get("loop", 1)
                for raw in ImageSequence.Iterator(source):
                    durations.append(raw.info.get("duration", 100))
                    frame = raw.convert("RGBA")
                    frame.thumbnail(target)
                    frames.append(mark_frame(frame, kind, company))
                frames[0].save(out, "WEBP", save_all=True, append_images=frames[1:],
                               duration=durations, loop=loop, quality=90, method=2)
                return "image/webp", out.getvalue()
            source.thumbnail(bounds)
            ImageOps.exif_transpose(source, in_place=True)
            mark_frame(source, kind, company).save(out, "JPEG", quality=91)
            return "image/jpeg", out.getvalue()
    except (Image.DecompressionBombError, OSError, ValueError, SyntaxError, EOFError):
        return None


def email_inquiry(app, db, grant, quote, body, content, digest):
    """A buyer can only contact our configured mailbox with a reviewed, server-priced quote."""
    reply = field(body, "reply", 180)
    if not re.fullmatch(r"[A-Za-z0-9._+%-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}", reply) or ".." in reply:
        raise ValueError("회신받을 이메일 주소를 확인해 주세요.")
    settings = app.load_mail_settings()
    recipient = settings.get("naver_email")
    if not recipient or not settings.get("has_password"):
        raise Denied(503, "메일 접수 설정을 확인 중입니다. 담당자에게 문의해 주세요.")
    with db:
        db.execute("CREATE TABLE IF NOT EXISTS ec_mail_limit (grant_id TEXT PRIMARY KEY, attempted REAL NOT NULL)")
        db.execute("BEGIN IMMEDIATE")
        current_grant(db, app, grant["id"])
        check_session(db, digest, grant["id"])
        now = time.time()
        reserved = db.execute("""INSERT INTO ec_mail_limit VALUES (?,?)
            ON CONFLICT(grant_id) DO UPDATE SET attempted=excluded.attempted
            WHERE attempted<=?""", (grant["id"], now, now - 60))
        if not reserved.rowcount:
            raise Denied(429, "같은 카탈로그의 메일 문의는 1분 간격으로 보낼 수 있습니다.")
    try:
        app.send_general_mail({
            "recipient_email": recipient, "save_credentials": False,
            "subject": f'[전자카탈로그] {grant["company"]} · {option_label(grant, quote)} 견적 문의',
            "body": (f'거래처   {grant["company"]}\n카탈로그   {grant["title"]}\n담당자   {grant["contact"]}\n'
                     f'회신 요청 주소 (거래처 입력)   {reply}\n\n'
                     f'첨부한 {len(quote["rows"])}개 상품의 견적과 재고, 납기 확인을 요청합니다.'),
        }, attachments=[dict(filename="소일브릿지_상품제안서.xlsx", data=content, content_type=export.FORMATS["xlsx"])])
    except (ValueError, OSError, RuntimeError):
        raise Denied(503, "메일 접수를 확인할 수 없습니다. 담당자에게 문의해 주세요.") from None
    return {"ok": True}


# Each active page keeps one pending HTTP request. Signal only the revoked grant
# after commit, so a reader can never wake up to the old authorization.
_readers = {}
_reader_lock = Lock()


def wake_readers(ident):
    with _reader_lock:
        for event in _readers.get(ident, ()):
            event.set()


def watch_access(db, app, ident, digest):
    event = Event()
    with _reader_lock:
        _readers.setdefault(ident, set()).add(event)
    try:
        deadline = time.monotonic() + 15
        while True:
            # Check after subscribing to cover a revoke that raced registration.
            # Periodic checks also cover expiry or changes from a second worker.
            event.clear()
            current_grant(db, app, ident)
            check_session(db, digest, ident)
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                return
            event.wait(min(remaining, 3))
    finally:
        with _reader_lock:
            _readers[ident].discard(event)
            if not _readers[ident]:
                del _readers[ident]


def check_session(db, digest, ident):
    if not db.execute("SELECT 1 FROM ec_sessions WHERE digest=? AND grant_id=? AND expires>?",
                      (digest, ident, time.time())).fetchone():
        raise Denied(401, "권한 변경 또는 열람 종료로 다시 접속해야 합니다. 열람 코드를 입력해 주세요.")


def buyer(h, app, db, url, body):
    match = re.fullmatch(r"/e-catalog/([0-9a-f]{32})(?:/([a-z]+))?", url.path)
    if not match:
        raise Denied(404)
    ident, action = match.groups()
    if not action and body is None:
        return h.send_bytes(SHELL.read_bytes(), "text/html; charset=utf-8")
    grant = current_grant(db, app, ident)
    version = h.headers.get("X-Catalog-Version")
    if version is not None and version != str(grant["version"]):
        raise Denied(401, "열람 권한이 변경되었습니다. 열람 코드를 다시 입력해 주세요.")
    if action == "unlock" and body is not None:
        return login(h, app, db, grant, body)
    digest = app.token_digest(h.cookie_value(COOKIE))
    check_session(db, digest, ident)
    # The session may have been replaced between the grant lookup and cookie validation.
    if current_grant(db, app, ident)["version"] != grant["version"]:
        raise Denied(401, "권한이 변경되었습니다. 열람 코드를 다시 입력해 주세요.")
    if action == "lock" and body is not None:
        with db:
            db.execute("DELETE FROM ec_sessions WHERE digest=?", (digest,))
        wake_readers(ident)
        return h.send_json({"ok": True})
    if action == "watch" and body is None:
        try:
            watch_access(db, app, ident, digest)
        except Denied as exc:
            if exc.status == 403:
                raise Denied(403, "열람 권한이 종료되었습니다. 담당자에게 문의해 주세요.") from None
            raise
        return h.send_json({"ok": True})
    if action == "check" and body is None:
        return h.send_json({"ok": True})
    if action == "logo" and body is not None:
        logo = db.execute("SELECT png FROM ec_logos WHERE grant_id=?", (ident,)).fetchone()
        if not logo:
            raise Denied(404)
        return h.send_bytes(logo[0], "image/png")
    if action == "data" and body is None:
        result = catalog_data(app, grant)
        current_grant(db, app, ident)
        check_session(db, digest, ident)
        result["chat"] = ""
        if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='ec_channels'").fetchone():
            channel = db.execute("SELECT chat FROM ec_channels WHERE grant_id=?", (ident,)).fetchone()
            if channel:
                result["chat"] = channel[0]
        result["logo"] = bool(db.execute("SELECT 1 FROM ec_logos WHERE grant_id=?", (ident,)).fetchone())
        return send_catalog(h, result)
    if action == "image" and body is not None:
        asset = picture(app, db, grant, body)
        # A remote image request may have taken long enough for access to be revoked.
        current_grant(db, app, ident)
        check_session(db, digest, ident)
        return send_image(h, asset)
    if action in ("quote", "xlsx", "pptx", "email") and body is not None:
        if action == "pptx" and not grant["ppt_enabled"]:
            raise Denied(403, "PPT 제안서 다운로드 권한이 없습니다.")
        details = {}
        quote = quotation(app, grant, body, details)
        current_grant(db, app, ident)
        check_session(db, digest, ident)
        if action == "quote":
            return h.send_json(quote)
        if quote != body.get("reviewed"):
            raise ValueError("단가 또는 조건이 변경되었습니다. 견적함을 다시 확인해 주세요.")
        extension = "pptx" if action == "pptx" else "xlsx"
        with _proposal_slots:
            document = proposal_document(app, db, grant, quote, details, extension, digest)
        current_grant(db, app, ident)
        check_session(db, digest, ident)
        if action == "email":
            return h.send_json(email_inquiry(app, db, grant, quote, body, document, digest))
        return h.send_bytes(document, export.FORMATS[extension],
                            download_name=f'소일브릿지_상품제안서_{today()}.{extension}')
    raise Denied(404)


def handle(h, app, post=False):
    try:
        body = None
        if post:
            origin = h.headers.get("Origin")
            if origin and urlsplit(origin).netloc != h.headers.get("Host", ""):
                raise Denied()
            if h.headers.get("X-Workhub-Catalog") != "1" or h.headers.get_content_type() != "application/json":
                raise Denied()
            size = int(h.headers.get("Content-Length", "0"))
            if not 0 < size <= 8 * 1024 * 1024:
                raise ValueError("요청 크기를 확인해 주세요.")
            body = json.loads(h.rfile.read(size))
            if not isinstance(body, dict):
                raise ValueError("요청 형식이 올바르지 않습니다.")
        url = urlsplit(h.path)
        with closing(app.connect_db()) as db:
            if url.path.startswith("/api/e-catalog/"):
                return manage(h, app, db, url.path, body)
            return buyer(h, app, db, url, body)
    except Denied as exc:
        # A backgrounded tab may already have cancelled its pending watch request.
        with suppress(ConnectionError):
            h.send_json({"error": exc.message}, status=exc.status)
    except (ValueError, TypeError, OverflowError) as exc:
        msg = str(exc) if type(exc) is ValueError and re.search("[가-힣]", str(exc)) else "입력값을 확인해 주세요."
        h.send_json({"error": msg}, status=400)
    except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
        return
    except (OSError, sqlite3.Error, KeyError):
        logging.exception("Catalog request failed")
        h.send_json({"error": "상품 자료를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요."}, status=503)
