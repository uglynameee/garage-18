"""Данные для публичного HTTP API автосервиса."""

from datetime import date
from urllib.parse import parse_qs

from reception import now, receive, lookup

GET = ("/api/v1/health", "/api/v1/services", "/api/v1/availability")
POST = ("/api/v1/requests", "/api/v1/requests/status")


def availability(db, query):
    """Свободны ли одновременно мастер и пост на весь интервал?"""
    args = parse_qs(query, keep_blank_values=True)
    local = now()
    try:
        day = date.fromisoformat(args.get("day", [str(local.date())])[0])
        duration = int(args.get("duration", ["60"])[0])
    except ValueError:
        raise ValueError("Проверьте дату ГГГГ-ММ-ДД и длительность в минутах")
    if day < local.date():
        raise ValueError("Дата уже прошла")
    if duration not in range(30, 601, 30):
        raise ValueError("Длительность от 30 до 600 минут с шагом 30")
    earliest = local.hour * 60 + local.minute if day == local.date() else -1
    # Генерация сетки времени и проверка перекрытий средствами SQLite.
    rows = db.execute(
        """
        WITH RECURSIVE times(t) AS (
          SELECT 540
          UNION ALL SELECT t+30 FROM times WHERE t+30+:duration<=1140
        )
        SELECT t AS start, printf('%02d:%02d',t/60,t%60) AS time
        FROM times
        WHERE t>:earliest
          AND EXISTS (
            SELECT 1 FROM bays b WHERE NOT EXISTS (
              SELECT 1 FROM orders o WHERE o.day=:day AND o.bay_id=b.id
                AND o.status!='Отменён' AND o.start<t+:duration AND o.finish>t
            )
          )
          AND EXISTS (
            SELECT 1 FROM mechanics m WHERE NOT EXISTS (
              SELECT 1 FROM orders o WHERE o.day=:day AND o.mechanic_id=m.id
                AND o.status!='Отменён' AND o.start<t+:duration AND o.finish>t
            )
          )
        ORDER BY t
        """,
        {"duration": duration, "earliest": earliest, "day": str(day)},
    )
    return {"day": str(day), "duration": duration, "slots": [dict(row) for row in rows]}


def read_api(db, path, query):
    if path == GET[0]:
        db.execute("SELECT id FROM services LIMIT 1").fetchone()
        return {"status": "ok", "api": "v1", "database": "SQLite"}
    if path == GET[2]:
        return availability(db, query)
    local = now()
    rows = db.execute("""SELECT s.id,s.name,s.price,c.name AS category
           FROM services s JOIN categories c ON c.id=s.category_id ORDER BY s.id""")
    return {
        "today": str(local.date()),
        "minutes": local.hour * 60 + local.minute,
        "currency": "RUB",
        "services": [dict(row) for row in rows],
    }


def write_api(db, path, payload):
    if path == POST[0]:
        if not db.execute(
            "SELECT 1 FROM services WHERE id=?", (payload.get("service"),)
        ).fetchone():
            raise ValueError("Выберите услугу из прайс-листа")
        return receive(db, payload), 201
    return lookup(db, payload), 200
