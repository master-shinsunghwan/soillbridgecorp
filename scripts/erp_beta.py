"""Restricted HTTPS front end for the isolated ERP stage only."""
from contextlib import closing
from html import escape
import json
import os
from pathlib import Path
import re
import sys
from urllib.parse import parse_qs, urlsplit

import workhub_delivery_app as app
import workhub_erp as erp

RIGHTS = ["erp_view", "erp_manage", "erp_hold", "erp_finance_view", "erp_finance_write"]
HOST = os.environ.get("WORKHUB_BETA_HOST", "")
FEED = Path("/feed/orders.json")


def configure():
    if (not re.fullmatch(r"[a-z0-9.-]+", HOST)
            or os.environ.get("WORKHUB_ERP_STAGE") != "isolated"
            or os.environ.get("WORKHUB_DATA_DIR") != "/stage-data"):
        raise RuntimeError("Invalid beta configuration")
    app.SESSION_COOKIE_NAME = "__Host-soilbridge_beta"
    app.WORKHUB_COOKIE_SECURE = True
    app.WORKHUB_COOKIE_SAMESITE = "Lax"
    with closing(app.connect_db()) as db, db:
        db.execute("CREATE TABLE IF NOT EXISTS beta_access("
                   "username TEXT PRIMARY KEY, activated INTEGER NOT NULL DEFAULT 0)")
    return BetaHandler


def invite(accounts):
    """Provision fresh IDs from stdin. Never overwrite an existing password."""
    with closing(app.connect_db()) as db, db:
        db.execute("BEGIN IMMEDIATE")
        for name, code in accounts.items():
            if not name.strip() or len(code) < 18:
                raise ValueError("Invalid invitation")
            app.create_bootstrap_user(db, name, name, "user", code, app.now_text())
            db.execute("UPDATE users SET permissions=? WHERE username=?", (json.dumps(RIGHTS), name))
            db.execute("INSERT INTO beta_access(username) VALUES (?)", (name,))


def member(name):
    with closing(app.connect_db()) as db:
        return db.execute("SELECT activated FROM beta_access WHERE username=?", (name,)).fetchone()


def activate(name, code, password, repeat):
    if password != repeat or password == code or not password.strip():
        raise ValueError("초기 코드와 다른 새 비밀번호를 두 칸에 동일하게 입력해 주세요.")
    app.validate_password_policy(password, name)
    with closing(app.connect_db()) as db, db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT password_hash FROM users JOIN beta_access USING(username) "
                         "WHERE username=? AND active=1 AND activated=0", (name,)).fetchone()
        if not row or not app.verify_password(code, row[0]):
            raise ValueError("이미 사용했거나 올바르지 않은 코드입니다.")
        db.execute("UPDATE users SET password_hash=?, updated_at=? WHERE username=?",
                   (app.password_hash(password), app.now_text(), name))
        db.execute("UPDATE beta_access SET activated=1 WHERE username=?", (name,))
        db.execute("DELETE FROM login_sessions WHERE username=?", (name,))


def login_page(first=False, message=""):
    extra = """
    <label>새 비밀번호<input type="password" name="new" minlength="10" autocomplete="new-password" required></label>
    <label>새 비밀번호 확인<input type="password" name="repeat" autocomplete="new-password" required></label>
    <small>10자 이상 · 서로 다른 문자 4종 이상 · 이름 제외</small>""" if first else ""
    return f"""<!doctype html><html lang="ko"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>소일브릿지 ERP · 베타</title><link rel="stylesheet" href="/static/erp/main.css">
    <link rel="stylesheet" href="/static/erp/beta.css"><body class="signin">
    <form method="post" action="{'/activate' if first else '/login'}">
    <b>SOILBRIDGE &nbsp; / &nbsp; ERP BETA</b><h1>{'첫 비밀번호 설정' if first else '소일브릿지 ERP'}</h1>
    <p>실제 주문은 조회 전용입니다. 장부와 재고는 베타에만 저장됩니다.</p>
    <label>아이디<input name="username" required maxlength="60" placeholder="이름과 직급 사이 한 칸" autocomplete="username"></label>
    <label>{'일회용 초기 코드' if first else '비밀번호'}<input type="password" name="password" required
      autocomplete="{'one-time-code' if first else 'current-password'}"></label>{extra}
    <strong role="alert">{escape(message)}</strong>
    <button class="primary">{'설정하고 시작하기' if first else '로그인'}</button>
    <a href="{'/login' if first else '/activate'}">{'로그인으로 돌아가기' if first else '처음 오셨나요? 초기 코드로 시작하기'}</a>
    </form></body></html>""".encode()


class BetaHandler(app.WorkhubHandler):
    @staticmethod
    def erp_stock_staff():
        with closing(app.connect_db()) as db:
            return [{"id": int(row["id"]), "name": row["display_name"]} for row in db.execute(
                "SELECT id,display_name FROM users JOIN beta_access USING(username) "
                "WHERE active=1 AND role='user' ORDER BY id")]

    def trusted(self):
        return self.headers.get("Host") == HOST and self.headers.get("X-Forwarded-Proto") == "https"

    def tester(self):
        user = self.current_user()
        record = user and member(user["username"])
        if record and record[0] and user["role"] == "user" and set(RIGHTS) <= set(user["permissions"]):
            # Workhub adds shared default permissions on startup. Do not propagate them.
            return {**user, "permissions": list(RIGHTS)}

    def login(self, first, size):
        def failed(msg, status=403):
            self.send_bytes(login_page(first, msg), "text/html; charset=utf-8", status)
        try:
            fields = parse_qs(self.rfile.read(size).decode(), max_num_fields=4)
        except ValueError:
            return failed("입력 내용을 확인해 주세요.", 400)
        name = fields.get("username", [""])[0].strip()[:60]
        password = fields.get("password", [""])[0]
        ip = self.client_ip()
        for key in ("", name):
            locked, msg = app.login_lock_status(key, ip)
            if locked:
                return failed(msg, 429)
        record = member(name)
        if not record or bool(record[0]) == first or not app.authenticate_user(name, password):
            for key in {"", name}:
                app.record_login_failure(key, ip)
            return failed("아이디와 입력값을 확인해 주세요. 첫 접속은 초기 코드로 시작하세요.")
        if first:
            try:
                activate(name, password, fields.get("new", [""])[0], fields.get("repeat", [""])[0])
            except ValueError as exc:
                return failed(str(exc), 400)
        app.clear_login_failures(name, ip)
        app.clear_login_failures("", ip)
        token = app.create_login_session(name)
        self.send_response(303)
        self.set_session_cookie(token)
        self.send_header("Location", "/erp")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

    def do_HEAD(self):
        if not self.trusted() or self.path not in ("/", "/login", "/activate"):
            return self.send_error(404)
        if self.path == "/":
            return self.send_redirect("/erp" if self.tester() else "/login")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(login_page(self.path == "/activate"))))
        self.end_headers()

    def do_GET(self):
        path = urlsplit(self.path).path
        if not self.trusted():
            return self.send_error(403)
        if path in ("/login", "/activate"):
            return self.send_bytes(login_page(path == "/activate"), "text/html; charset=utf-8")
        if (re.fullmatch(r"/static/erp/[\w-]+\.(css|js|woff2)", self.path)
                or self.path in ("/lucide/dist/esm/lucide.js", "/static/product-search/pretendard.woff2")):
            return super().do_GET()
        if path not in ("/", "/erp", "/api/erp", "/api/beta/orders"):
            return self.send_error(404)
        user = self.tester()
        if path == "/":
            return self.send_redirect("/erp" if user else "/login")
        if not user:
            if path == "/erp":
                return self.send_redirect("/login")
            return self.send_json({"error": "다시 로그인해 주세요."}, 401)
        if path == "/api/beta/orders":
            if not FEED.is_file():
                return self.send_json({"error": True, "rows": [], "success": None})
            return self.send_bytes(FEED.read_bytes(), "application/json; charset=utf-8")
        if path == "/erp":
            page = (erp.ROOT / "erp" / "index.html").read_text(encoding="utf-8")
            page = page.replace("</head>", '<link rel="stylesheet" href="/static/erp/beta.css">'
                                '<script type="module" src="/static/erp/beta.js"></script></head>')
            page = page.replace('<button id="home">Workhub 복귀</button>',
                                '<button id="liveOrders">발주모아 주문</button>'
                                '<form method="post" action="/logout"><button id="home">로그아웃</button></form>')
            page = page.replace("<body>", '<body class="beta">').replace("<b>ERP</b>", "<b>ERP · BETA</b>")
            return self.send_bytes(page.encode(), "text/html; charset=utf-8")
        return erp.handle(self, user)

    def do_POST(self):
        if not self.trusted() or self.headers.get("Origin") != "https://" + HOST:
            return self.send_error(403)
        if self.path == "/logout":
            app.delete_login_session(self.cookie_value(app.SESSION_COOKIE_NAME))
            self.send_response(303)
            self.clear_session_cookie()
            self.send_header("Cache-Control", "no-store")
            self.send_header("Location", "/login")
            self.end_headers()
            return
        if self.path in ("/login", "/activate"):
            size = self.headers.get("Content-Length", "")
            if (not re.fullmatch("[0-9]{1,4}", size) or not 0 < int(size) <= 4096
                    or self.headers.get_content_type() != "application/x-www-form-urlencoded"):
                return self.send_error(400)
            return self.login(self.path == "/activate", int(size))
        if self.path not in ("/api/erp", "/api/erp/balju"):
            return self.send_error(404)
        user = self.tester()
        if not user:
            return self.send_json({"error": "다시 로그인해 주세요."}, 401)
        return erp.handle(self, user, post=True)


if __name__ == "__main__":
    configure()
    invite(json.load(sys.stdin))
    print("Beta invitations created")
