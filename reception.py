"""Приём заявок, оформление визита и перенос данных первой версии."""

import re
import secrets
from datetime import datetime, date, timezone, timedelta
from database import ROOT, today, booking


def upgrade(db):
    if db.execute("PRAGMA user_version").fetchone()[0] >= 2:
        return
    schema = (ROOT / "schema.sql").read_text(encoding="utf8")
    db.executescript(
        "BEGIN IMMEDIATE;\n" + schema[schema.index("-- Версия 2.") :] + "\nCOMMIT;"
    )


def now():
    return datetime.now(timezone(timedelta(hours=4)))


def field(p, key, limit=60, minimum=1):
    value = p.get(key, "")
    if (
        not isinstance(value, str)
        or not minimum <= len(value.strip()) <= limit
        or "\x00" in value
    ):
        raise ValueError("Проверьте заполнение полей и длину текста")
    return value.strip()


def phone_number(p):
    raw = field(p, "phone", 30)
    if not re.fullmatch(r"[0-9+()\s-]+", raw):
        raise ValueError("Проверьте номер телефона")
    digits = re.sub(r"[^0-9]", "", raw)
    if len(digits) == 10:
        digits = "7" + digits
    if len(digits) != 11 or digits[0] not in "78":
        raise ValueError("Укажите 10 цифр или 11 цифр с 8 или +7")
    return "7" + digits[1:]


def plate_number(raw, optional=False):
    plate = re.sub(r"[\s-]", "", raw.upper()).translate(
        str.maketrans("ABEKMHOPCTYX", "АВЕКМНОРСТУХ")
    )
    if optional and not plate:
        return ""
    if not re.fullmatch(r"[А-ЯA-Z0-9]{5,12}", plate):
        raise ValueError("Проверьте госномер. Пример — А123ВС18")
    return plate


def receive(db, p):
    day = date.fromisoformat(p["day"])
    start = int(p["start"])
    local = now()
    if day < local.date() or (
        day == local.date() and start <= local.hour * 60 + local.minute
    ):
        raise ValueError("Выберите будущее время по Ижевску")
    if start % 30 or not 540 <= start <= 1110:
        raise ValueError("Выберите время с 09:00 до 18:30")
    key = secrets.token_urlsafe(24)
    rid = db.execute(
        """INSERT INTO requests(access_key,name,phone,make,model,plate,service_id,day,start,note)
                 VALUES(?,?,?,?,?,?,?,?,?,?)""",
        (
            key,
            field(p, "name", 80, 2),
            phone_number(p),
            field(p, "make"),
            field(p, "model"),
            plate_number(field(p, "plate", 20, 0), True),
            int(p["service"]),
            str(day),
            start,
            field(p, "note", 500, 0),
        ),
    ).lastrowid
    return {"id": rid, "key": key}


def lookup(db, p):
    # Доступ по случайному ключу. Контактные данные здесь не выдаются.
    result = db.execute(
        """SELECT i.id,i.status,coalesce(
                  (SELECT s.name FROM jobs j JOIN services s ON j.service_id=s.id
                   WHERE j.order_id=i.order_id ORDER BY j.rowid LIMIT 1), i.service) AS service,
                  i.day,i.start,i.assigned_day,
                  i.assigned_start,i.order_status,i.reply
                  FROM inbox i JOIN requests r ON i.id=r.id WHERE r.access_key=?""",
        (field(p, "key", 80),),
    ).fetchone()
    if not result:
        raise ValueError("Заявка не найдена")
    return dict(result)


def find_vehicle(db, p):
    plate = plate_number(field(p, "plate", 20))
    phone = phone_number(p)
    name = field(p, "name", 80, 2)
    make, model = field(p, "make"), field(p, "model")
    existing = next(
        (
            r
            for r in db.execute("SELECT * FROM fleet")
            if plate_number_safe(r["plate"]) == plate
        ),
        None,
    )
    if existing:
        if existing["phone"] != phone:
            raise ValueError(
                "У автомобиля в базе другой телефон. Уточните данные владельца."
            )
        if (
            existing["make"].casefold() != make.casefold()
            or existing["model"].casefold() != model.casefold()
        ):
            raise ValueError(
                "Госномер уже указан для другой марки или модели. Проверьте данные."
            )
        return existing["id"]
    client = db.execute("SELECT id FROM clients WHERE phone=?", (phone,)).fetchone()
    cid = (
        client[0]
        if client
        else db.execute(
            "INSERT INTO clients(name,phone) VALUES(?,?)", (name, phone)
        ).lastrowid
    )
    mid = next(
        (
            r["id"]
            for r in db.execute("SELECT * FROM makes")
            if r["name"].casefold() == make.casefold()
        ),
        None,
    )
    if mid is None:
        mid = db.execute("INSERT INTO makes(name) VALUES(?)", (make,)).lastrowid
    model_id = next(
        (
            r["id"]
            for r in db.execute("SELECT * FROM models WHERE make_id=?", (mid,))
            if r["name"].casefold() == model.casefold()
        ),
        None,
    )
    if model_id is None:
        model_id = db.execute(
            "INSERT INTO models(make_id,name) VALUES(?,?)", (mid, model)
        ).lastrowid
    return db.execute(
        "INSERT INTO cars(client_id,model_id,plate) VALUES(?,?,?)",
        (cid, model_id, plate),
    ).lastrowid


def plate_number_safe(raw):
    try:
        return plate_number(raw)
    except ValueError:
        return raw


def process(db, p):
    # Вызывается внутри одной транзакции BEGIN IMMEDIATE в app.py.
    walk = p["action"] == "walk"
    if not walk:
        rid = int(p["rid"])
        if not db.execute(
            "SELECT id FROM requests WHERE id=? AND status='Новая'", (rid,)
        ).fetchone():
            raise ValueError("Заявка уже обработана. Обновите список.")
        if p["action"] == "decline":
            db.execute(
                """UPDATE requests SET status='Отклонена',reply=?,
                       decision_time=datetime('now','+4 hours') WHERE id=?""",
                (field(p, "reply", 250), rid),
            )
            return 0
    day = date.fromisoformat(p["day"])
    if day < today() or (walk and day != today()):
        raise ValueError("Проверьте дату визита")
    start, duration = int(p["start"]), int(p["duration"])
    if duration < 30 or start + duration > 1140:
        raise ValueError("Работы должны закончиться до 19:00")
    car = find_vehicle(db, p)
    oid = booking(
        db,
        car,
        int(p["bay"]),
        int(p["master"]),
        str(day),
        start,
        duration,
        field(p, "note", 500, 0),
        int(p["service"]),
    )
    if walk:
        db.execute("UPDATE orders SET status='В работе' WHERE id=?", (oid,))
    else:
        db.execute(
            """UPDATE requests SET status='Подтверждена',order_id=?,
                   decision_time=datetime('now','+4 hours') WHERE id=?""",
            (oid, rid),
        )
    return oid
