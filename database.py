import sqlite3
from datetime import datetime, timezone, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def today():
    return datetime.now(timezone(timedelta(hours=4))).date()


def connect(path=ROOT / "garage.db"):
    db = sqlite3.connect(path)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    return db


def booking(db, car, bay, master, day, start, duration, note, service):
    oid = db.execute(
        "INSERT INTO orders(car_id,bay_id,mechanic_id,day,start,finish,complaint) VALUES(?,?,?,?,?,?,?)",
        (car, bay, master, day, start, start + duration, note),
    ).lastrowid
    add_job(db, oid, service)
    return oid


def add_job(db, oid, service):
    if not db.execute(
        "INSERT INTO jobs SELECT ?,id,price FROM services WHERE id=?", (oid, service)
    ).rowcount:
        raise ValueError("Выберите услугу")


def initialize(db):
    db.executescript((ROOT / "schema.sql").read_text(encoding="utf8"))
    with db:

        def names(table, values):
            db.executemany(
                f"INSERT INTO {table}(name) VALUES(?)",
                [(v,) for v in values.split("|")],
            )

        names("bays", "Пост 01|Пост 02|Пост 03|Пост 04")
        names("categories", "Обслуживание|Ходовая|Электрика|Шиномонтаж")
        names("suppliers", "ИжДеталь|Мотор Опт|Кама Снабжение")
        db.executemany(
            "INSERT INTO mechanics(name,specialty) VALUES(?,?)",
            [
                ("Илья Волков", "Механик"),
                ("Антон Лапин", "Диагност"),
                ("Роман Ким", "Механик"),
                ("Иван Серов", "Шиномонтажник"),
            ],
        )
        db.executemany(
            "INSERT INTO services(category_id,name,price) VALUES(?,?,?)",
            [
                (1, "Замена масла", 900),
                (2, "Замена колодок", 1800),
                (3, "Диагностика", 1500),
                (4, "Шиномонтаж", 2800),
                (1, "Замена свечей", 1200),
                (2, "Развал-схождение", 2100),
                (2, "Ремонт подвески", 4200),
                (3, "Замена АКБ", 600),
                (1, "Плановое ТО", 3400),
            ],
        )
        for i, (name, price, stock) in enumerate(
            [
                ("Фильтр масляный", 550, 12),
                ("Масло 5W-40, 4 л", 3200, 10),
                ("Колодки, комплект", 2900, 2),
                ("Свеча зажигания", 410, 24),
                ("АКБ 60 А·ч", 6900, 1),
                ("Воздушный фильтр", 800, 7),
            ],
            1,
        ):
            db.execute(
                "INSERT INTO parts VALUES(?,?,?,?,?)",
                (i, f"IZ-{100+i}", name, price, 2),
            )
            db.execute(
                "INSERT INTO receipts(supplier_id,part_id,qty,cost,stamp) VALUES(?,?,?,?,datetime('now','+4 hours','-8 days'))",
                (1 + i % 3, i, stock, price * 7 // 10),
            )
        names("makes", "LADA|Kia|Toyota|Renault|Hyundai|Skoda|Volkswagen|Ford")
        for i, (brand, model, name) in enumerate(
            [
                (1, "2114", "Артём Орлов"),
                (2, "Rio", "Мария Соколова"),
                (3, "Camry", "Денис Котов"),
                (4, "Logan", "Олег Миронов"),
                (5, "Solaris", "Дарья Громова"),
                (6, "Octavia", "Иван Белов"),
                (7, "Polo", "Ирина Морозова"),
                (1, "Vesta", "Алексей Смирнов"),
                (8, "Focus", "Никита Зуев"),
                (3, "Corolla", "Елена Гусева"),
            ],
            1,
        ):
            db.execute("INSERT INTO clients VALUES(?,?,?)", (i, name, f"7000000{i:04}"))
            db.execute("INSERT INTO models VALUES(?,?,?)", (i, brand, model))
            db.execute(
                "INSERT INTO cars VALUES(?,?,?,?,NULL)", (i, i, i, f"А{106+i*37}КМ18")
            )
        slots = [
            (1, 9, 2, 1, 3),
            (2, 9.5, 2.5, 3, 2),
            (3, 10, 3, 7, 1),
            (4, 9, 1.5, 4, 3),
            (1, 12, 2, 2, 1),
            (2, 13, 2, 8, 0),
            (3, 14, 2.5, 9, 0),
            (4, 11.5, 2, 4, 1),
            (1, 15, 3, 6, 0),
            (4, 15, 2, 4, 0),
        ]
        for offset in range(-7, 3):
            day = str(today() + timedelta(days=offset))
            for i, (bay, h, d, s, step) in enumerate(slots[: 6 if offset else 10], 1):
                oid = booking(db, i, bay, bay, day, int(h * 60), int(d * 60), "", s)
                for status in ["В работе", "Готов", "Выдан"][
                    : 3 if offset < 0 else 0 if offset > 0 else step
                ]:
                    db.execute("UPDATE orders SET status=? WHERE id=?", (status, oid))
                    if status == "В работе" and s == 1:
                        for part in [1, 2]:
                            db.execute(
                                "INSERT INTO used_parts(order_id,part_id,qty,price) SELECT ?,id,1,price FROM parts WHERE id=?",
                                (oid, part),
                            )
                    if status == "Готов":
                        db.execute(
                            "INSERT INTO payments(order_id,amount,method,stamp) SELECT id,?, 'Карта',? FROM orders WHERE id=?",
                            (
                                (
                                    500
                                    if step == 2 and not offset
                                    else db.execute(
                                        "SELECT total FROM tickets WHERE id=?", (oid,)
                                    ).fetchone()[0]
                                ),
                                day + " 12:00:00",
                                oid,
                            ),
                        )
