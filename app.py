import json
import api
import webbrowser
import sqlite3
from datetime import date
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from database import ROOT, connect, today, booking, add_job, initialize

import os
import secrets
import time
from http.cookies import SimpleCookie, CookieError
from contextlib import closing
from threading import Lock
from reception import receive, lookup, process, upgrade, now, plate_number


def requests_list(db):
    return [
        dict(row)
        for row in db.execute(
            "SELECT * FROM inbox ORDER BY (status='Новая') DESC,id DESC"
        )
    ]


def state(db):
    def rows(sql):
        return [dict(row) for row in db.execute(sql)]

    result = {
        name: rows("SELECT * FROM " + name)
        for name in (
            "fleet",
            "clients",
            "mechanics",
            "bays",
            "services",
            "inventory",
            "suppliers",
            "jobs",
            "used_parts",
            "payments",
            "history",
            "performance",
            "cash_daily",
        )
    }
    result["tickets"] = rows("SELECT * FROM tickets ORDER BY day DESC,start,id")
    result["today"] = str(today())
    result["inbox"] = requests_list(db)
    local = now()
    result["minutes"] = local.hour * 60 + local.minute
    return result


def change(db, p):
    action = p["action"]
    oid = int(p.get("oid", 0))

    def field(key):
        value = p[key].strip()
        if not value:
            raise ValueError("Заполните обязательные поля")
        return value

    def number(key):
        n = int(p[key])
        if not 0 < n <= 10000000:
            raise ValueError("Проверьте количество или сумму")
        return n

    if action in ("walk", "approve", "decline"):
        return process(db, p)
    if action == "car":
        client = int(p["client"])
        if not client:
            phone = "".join(c for c in field("phone") if c.isdigit())
            if len(phone) == 10:
                phone = "7" + phone
            if len(phone) != 11 or phone[0] not in "78":
                raise ValueError("Телефон должен содержать 10 либо 11 цифр")
            client = db.execute(
                "INSERT INTO clients(name,phone) VALUES(?,?)",
                (field("name"), "7" + phone[1:]),
            ).lastrowid
        make, model = field("make").upper(), field("model").upper()
        make = next(
            (
                r[0]
                for r in db.execute("SELECT name FROM makes")
                if r[0].upper() == make
            ),
            make,
        )
        db.execute("INSERT OR IGNORE INTO makes(name) VALUES(?)", (make,))
        mid = db.execute(
            "SELECT id FROM makes WHERE name=? COLLATE NOCASE", (make,)
        ).fetchone()[0]
        row = db.execute(
            "SELECT id FROM models WHERE make_id=? AND name=? COLLATE NOCASE",
            (mid, model),
        ).fetchone()
        model_id = (
            row[0]
            if row
            else db.execute(
                "INSERT INTO models(make_id,name) VALUES(?,?)", (mid, model)
            ).lastrowid
        )
        db.execute(
            "INSERT INTO cars(client_id,model_id,plate,vin) VALUES(?,?,?,?)",
            (
                client,
                model_id,
                plate_number(field("plate")),
                p["vin"].strip().upper() or None,
            ),
        )
    elif action == "book":
        day = date.fromisoformat(p["day"])
        if day < today():
            raise ValueError("Выберите сегодняшнюю или будущую дату")
        return booking(
            db,
            number("car"),
            number("bay"),
            number("master"),
            str(day),
            number("start"),
            number("duration"),
            p["note"].strip(),
            number("service"),
        )
    elif action == "status":
        db.execute("UPDATE orders SET status=? WHERE id=?", (p["status"], oid))
    elif action == "job":
        add_job(db, oid, number("service"))
    elif action == "use":
        db.execute(
            "INSERT INTO used_parts(order_id,part_id,qty,price) SELECT ?,id,?,price FROM parts WHERE id=?",
            (oid, number("qty"), number("part")),
        )
    elif action == "pay":
        db.execute(
            "INSERT INTO payments(order_id,amount,method) VALUES(?,?,?)",
            (oid, number("amount"), field("method")),
        )
    elif action == "receipt":
        part = int(p["part"])
        if not part:
            part = db.execute(
                "INSERT INTO parts(sku,name,price,minimum) VALUES(?,?,?,?)",
                (field("sku"), field("name"), number("price"), number("minimum")),
            ).lastrowid
        db.execute(
            "INSERT INTO receipts(supplier_id,part_id,qty,cost) VALUES(?,?,?,?)",
            (number("supplier"), part, number("qty"), number("cost")),
        )
    elif action == "price":
        db.execute(
            "UPDATE services SET price=? WHERE id=?",
            (number("price"), number("service")),
        )
    else:
        raise ValueError("Неизвестная операция")
    return oid


HOST = "127.0.0.1:8018"
URL = "http://" + HOST
PASSWORD = os.environ.get("GARAGE_PASSWORD") or "123"
sessions = {}
lock = Lock()
lifetime = 8 * 3600
assets = {
    "/assets/" + f.name: f
    for f in (ROOT / "assets").iterdir()
    if f.suffix in (".png", ".woff2")
}
public_files = {
    "/docs": "docs.html",
    "/": "index.html",
    "/site.js": "site.js",
    "/site.css": "site.css",
}
private_files = {
    "/admin": "admin.html",
    "/main.js": "main.js",
    "/style.css": "style.css",
}
types = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".png": "image/png",
    ".woff2": "font/woff2",
}


class Handler(BaseHTTPRequestHandler):
    def reply(self, data, code=200, kind="application/json", cookie=None):
        if kind == "application/json":
            data = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", kind)
        self.send_header(
            "Cache-Control",
            (
                "private, max-age=3600"
                if kind in ("image/png", "font/woff2")
                else "no-store"
            ),
        )
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        if cookie is not None:
            self.send_header(
                "Set-Cookie",
                f"garage={cookie}; HttpOnly; SameSite=Strict; Path=/; Max-Age={lifetime if cookie else 0}",
            )
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def session(self):
        cookies = SimpleCookie()
        try:
            cookies.load(self.headers.get("Cookie", ""))
        except CookieError:
            return ""
        token = cookies["garage"].value if "garage" in cookies else ""
        with lock:
            return token if sessions.get(token, 0) > time.monotonic() else ""

    def do_GET(self):
        if self.headers.get("Host") != HOST:
            return self.send_error(403)
        path = self.path.split("?")[0]
        if path.startswith("/api/v1/"):
            if path not in api.GET:
                return self.reply(
                    {
                        "error": (
                            "Используйте POST"
                            if path in api.POST
                            else "Маршрут не найден"
                        )
                    },
                    405 if path in api.POST else 404,
                )
            try:
                with closing(connect()) as db:
                    return self.reply(
                        api.read_api(db, path, self.path.partition("?")[2])
                    )
            except ValueError as error:
                return self.reply({"error": str(error)}, 400)
            except sqlite3.Error:
                return self.reply({"error": "База временно недоступна"}, 503)
        if path in private_files or path in ("/api", "/api/inbox"):
            if not self.session():
                if path == "/admin":
                    self.send_response(303)
                    self.send_header("Location", "/#login")
                    self.end_headers()
                    return
                return self.reply({"error": "Войдите в систему"}, 401)
        if path in ("/api", "/api/inbox", "/catalog"):
            with closing(connect()) as db:
                db.execute("BEGIN")
                if path == "/catalog":
                    local = now()
                    return self.reply(
                        {
                            "today": str(local.date()),
                            "minutes": local.hour * 60 + local.minute,
                            "services": [
                                dict(row)
                                for row in db.execute(
                                    "SELECT id,name,price FROM services ORDER BY id"
                                )
                            ],
                        }
                    )
                return self.reply(state(db) if path == "/api" else requests_list(db))
        if path in assets:
            file = assets[path]
        elif path in public_files or path in private_files:
            file = ROOT / (public_files.get(path) or private_files[path])
        else:
            return self.send_error(404)
        self.reply(file.read_bytes(), kind=types[file.suffix])

    def do_POST(self):
        public_api = self.path in api.POST
        origin = self.headers.get("Origin")
        if self.headers.get("Host") != HOST or not (
            origin == URL or (public_api and origin is None)
        ):
            return self.reply({"error": "Недопустимый источник запроса"}, 403)
        if self.headers.get_content_type() != "application/json":
            return self.reply({"error": "Ожидается application/json"}, 415)
        try:
            size = int(self.headers.get("Content-Length", 0))
            if not 0 < size <= 16384:
                return self.reply({"error": "Некорректный размер запроса"}, 400)
            p = json.loads(self.rfile.read(size))
            if not isinstance(p, dict) or not all(
                type(v) in (int, str) for v in p.values()
            ):
                raise ValueError("Проверьте поля формы")
            if self.path == "/login":
                if p.get("login") != "admin" or not secrets.compare_digest(
                    str(p.get("password", "")).encode(), PASSWORD.encode()
                ):
                    return self.reply({"error": "Неверный логин или пароль"}, 401)
                token = secrets.token_urlsafe(32)
                with lock:
                    for key in list(sessions):
                        if sessions[key] < time.monotonic():
                            del sessions[key]
                    sessions[token] = time.monotonic() + lifetime
                return self.reply({"ok": True}, cookie=token)
            if self.path == "/logout":
                token = self.session()
                with lock:
                    sessions.pop(token, None)
                return self.reply({"ok": True}, cookie="")
            if self.path == "/api" and not self.session():
                return self.reply({"error": "Войдите в систему"}, 401)
            code = 200
            with closing(connect()) as db, db:
                if public_api:
                    result, code = api.write_api(db, self.path, p)
                elif self.path == "/status":
                    result = lookup(db, p)
                elif self.path == "/request":
                    result = receive(db, p)
                elif self.path == "/api":
                    db.execute("BEGIN IMMEDIATE")
                    result = {"oid": change(db, p)}
                else:
                    return self.send_error(404)
            self.reply(result, code)
        except (
            sqlite3.Error,
            ValueError,
            TypeError,
            KeyError,
            OverflowError,
            AttributeError,
        ) as e:
            msg = str(e)
            if "UNIQUE" in msg:
                msg = "Такая запись уже есть. Проверьте телефон, госномер, артикул или услугу."
            elif not msg or not msg[0].isalpha() or msg[0].isascii():
                msg = "Проверьте данные и формат полей"
            self.reply({"error": msg}, 400)


if __name__ == "__main__":
    with closing(connect()) as db:
        if not db.execute("SELECT 1 FROM sqlite_master WHERE name='orders'").fetchone():
            initialize(db)
        else:
            upgrade(db)
    with ThreadingHTTPServer(("127.0.0.1", 8018), Handler) as server:
        print(URL)
        webbrowser.open(URL)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
