from database import ROOT, connect, initialize
import sqlite3

db = connect(":memory:")
initialize(db)


def reject(sql, reason):
    try:
        db.execute(sql)
    except sqlite3.IntegrityError as e:
        assert reason in str(e), e
        print("OK", e)
    else:
        raise AssertionError(sql)


for ids in ["2,1,2", "2,2,1", "1,2,2"]:
    reject(
        f"""INSERT INTO orders(car_id,bay_id,mechanic_id,day,start,finish,complaint)
    SELECT {ids},day,540,570,'' FROM orders WHERE id=43""",
        "занят",
    )
reject("UPDATE orders SET status='Выдан' WHERE id=44", "остаток")
reject(
    "INSERT INTO payments(order_id,amount,method) VALUES(44,1001,'СБП')", "превышает"
)
reject("INSERT INTO used_parts VALUES(NULL,45,1,1000,1)", "Недостаточно")
reject("UPDATE orders SET status='Готов' WHERE id=43", "переход")
reject("DELETE FROM payments", "неизменяемы")
db.execute("UPDATE services SET price=123 WHERE id=1")
assert db.execute("SELECT labor FROM tickets WHERE id=43").fetchone()[0] == 900
assert db.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
assert not db.execute("PRAGMA foreign_key_check").fetchall()
db.executescript((ROOT / "reports.sql").read_text(encoding="utf8"))
print("OK")

# Два клиента претендуют на один пост. Повторный заказ не должен пройти.
from reception import receive, process, lookup
from datetime import timedelta
from database import today

p = dict(
    name="Клиент 1",
    phone="89990000001",
    make="LADA",
    model="2114",
    plate="A777BC18",
    day=str(today() + timedelta(days=5)),
    service=1,
    start=600,
    duration=60,
    bay=1,
    master=1,
    action="approve",
)
q = dict(p, name="Клиент 2", phone="89990000002", plate="Е555АА18")
with db:
    a = receive(db, p)
    b = receive(db, q)
    p["rid"] = a["id"]
    q["rid"] = b["id"]
    oid = process(db, p)
assert lookup(db, a)["status"] == "Подтверждена"
try:
    with db:
        db.execute("BEGIN IMMEDIATE")
        process(db, q)
except sqlite3.IntegrityError as e:
    assert "занят" in str(e)
else:
    raise AssertionError("Конфликт не обнаружен")
assert lookup(db, b)["status"] == "Новая"
assert not db.execute("SELECT id FROM cars WHERE plate='Е555АА18'").fetchone()
with db:
    process(db, dict(q, start=660))
try:
    with db:
        process(db, dict(p, start=750))
except ValueError as e:
    assert "обработана" in str(e)
else:
    raise AssertionError("Повторная обработка заявки")
with db:
    walk = process(db, dict(p, action="walk", day=str(today()), start=1080))
assert (
    db.execute("SELECT status FROM orders WHERE id=?", (walk,)).fetchone()[0]
    == "В работе"
)
assert db.execute("SELECT count(*) FROM cars WHERE plate='А777ВС18'").fetchone()[0] == 1
assert not db.execute("PRAGMA foreign_key_check").fetchall()
print("OK: заявка, пересечение, откат, перенос, повторная обработка и приём без записи")
