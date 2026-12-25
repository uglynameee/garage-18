"""HTTP-тесты на отдельной временной базе. Запуск python -m unittest -v."""

import json
import tempfile
import threading
import unittest
from contextlib import closing
from datetime import timedelta
from http.client import HTTPConnection
from pathlib import Path
from unittest.mock import patch

import app
from database import connect, initialize, today


class GarageAPI(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        folder = tempfile.TemporaryDirectory()
        cls.addClassCleanup(folder.cleanup)
        path = Path(folder.name) / "test.db"
        with closing(connect(path)) as db:
            initialize(db)
        srv = app.ThreadingHTTPServer(("127.0.0.1", 0), app.Handler)
        cls.port = srv.server_port
        host = f"127.0.0.1:{cls.port}"
        override = patch.multiple(
            app, HOST=host, URL="http://" + host, connect=lambda: connect(path)
        )
        override.start()
        cls.addClassCleanup(override.stop)
        cls.addClassCleanup(srv.server_close)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        cls.addClassCleanup(srv.shutdown)
        cls.day = str(today() + timedelta(days=3))

    def call(self, path, body=None, code=200, **headers):
        with closing(HTTPConnection("127.0.0.1", self.port, timeout=5)) as http:
            if body is None:
                http.request("GET", path)
            else:
                http.request(
                    "POST",
                    path,
                    json.dumps(body),
                    {"Content-Type": "application/json", **headers},
                )
            response = http.getresponse()
            data = json.loads(response.read())
            self.assertEqual(response.status, code, data)
            return data

    def test_services(self):
        self.assertEqual(self.call("/api/v1/health")["database"], "SQLite")
        rows = self.call("/api/v1/services")["services"]
        self.assertEqual(rows[0]["price"], 900)
        self.assertEqual(set(rows[0]), {"id", "name", "price", "category"})

    def test_time(self):
        url = "/api/v1/availability?day=" + self.day
        slots = self.call(url + "&duration=60")["slots"]
        self.assertEqual([slots[0]["time"], slots[-1]["time"]], ["09:00", "18:00"])
        self.assertEqual(len(slots), 19)
        self.call(url + "&duration=10", code=400)
        self.call("/api/v1/availability?day=invalid", code=400)

    def test_no_free_bay(self):
        day = str(today() + timedelta(days=1))
        busy = self.call("/api/v1/availability?duration=30&day=" + day)["slots"]
        self.assertNotIn("10:00", [row["time"] for row in busy])
        self.assertIn("10:30", [row["time"] for row in busy])

    def test_request(self):
        body = dict(
            name="Тест",
            phone="70000000077",
            make="LADA",
            model="Vesta",
            day=self.day,
            service=1,
            start=900,
        )
        self.call("/api/v1/requests", dict(body, phone="123"), 400)
        self.call("/api/v1/requests", dict(body, service=777), 400)
        data = self.call("/api/v1/requests", body, 201)
        status = self.call("/api/v1/requests/status", {"key": data["key"]})
        self.assertEqual(status["id"], data["id"])
        self.assertEqual(status["status"], "Новая")
        self.assertNotIn("phone", status)
        self.call("/api/v1/requests/status", {"key": "wrong"}, 400)

    def test_permissions(self):
        self.call("/api", code=401)
        self.call("/api/inbox", code=401)
        self.call("/api/v1/requests", {}, 403, Origin="https://example.org")
        self.call("/api/v1/requests", code=405)
        self.call("/api/v1/other", code=404)
