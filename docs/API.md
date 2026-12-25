# Гараж-18 · HTTP API v1

Базовый адрес после запуска приложения — `http://127.0.0.1:8018/api/v1`. В браузере доступна [страница запросов](http://127.0.0.1:8018/docs). Для POST используйте заголовок `Content-Type: application/json`. Время местное, Ижевск (UTC+4). Суммы в рублях.

## Пример записи без интерфейса

Код запускается в отдельном терминале при работающем сервере. Он создаст одну демонстрационную заявку на завтра. Она появится в панели администратора в разделе **Заявки**.

```python
import json
from datetime import date, timedelta
from urllib.request import Request, urlopen

base = "http://127.0.0.1:8018/api/v1/"

def call(path, body=None):
    raw = json.dumps(body).encode() if body is not None else None
    request = Request(base + path, data=raw, headers={"Content-Type": "application/json"})
    with urlopen(request, timeout=5) as response:
        return json.load(response)

tomorrow = date.fromisoformat(call("services")["today"]) + timedelta(days=1)
slots = call(f"availability?day={tomorrow}&duration=60")["slots"]
if not slots:
    raise SystemExit("На завтра нет свободного часа")
result = call("requests", {
    "name": "Демо Клиент", "phone": "70000000077",
    "make": "LADA", "model": "Vesta", "plate": "Х077ХХ18",
    "service": 1, "day": str(tomorrow), "start": slots[0]["start"],
    "note": "Проверить фильтр"
})
print("Заявка", result["id"])
print(call("requests/status", {"key": result["key"]})["status"])
```

## GET /health

Возвращает `200` при доступности таблицы услуг.

```json
{"status":"ok","api":"v1","database":"SQLite"}
```

## GET /services

Ответ содержит текущую дату `today`, число минут с полуночи `minutes`, валюту `currency` и массив `services`. Пример одного элемента массива при исходных ценах приведён ниже.

```json
{"id":1,"name":"Замена масла","price":900,"category":"Обслуживание"}
```

## GET /availability

Параметр `day` задаёт дату в формате ГГГГ-ММ-ДД, по умолчанию сегодня. Параметр `duration` задаёт длительность от 30 до 600 минут с шагом 30, по умолчанию 60. Запрос [свободного времени на полчаса](http://127.0.0.1:8018/api/v1/availability?duration=30) возвращает дату, длительность и массив `slots`.

Каждый элемент содержит `start` в минутах с полуночи и строку `time`, например `{"start":600,"time":"10:00"}`. Если мест нет, массив пуст. Проверка не резервирует пост.

## POST /requests

| Поле | Что передать |
| --- | --- |
| name | Имя клиента, от 2 до 80 символов |
| phone | Строка из 10 цифр или номер с 8 либо +7 |
| make, model | Марка и модель, до 60 символов каждое поле |
| service | Числовой идентификатор из списка услуг |
| day, start | Желаемая дата и время начала в минутах с полуночи. Выберите будущее время из `slots` |
| plate | Необязательный госномер |
| note | Необязательный комментарий, до 500 символов |

Ответ `201 Created` содержит числовой `id` и случайный `key`. Сохраните ключ у себя для просмотра статуса. Повторный запрос создаёт ещё одну заявку. Окончательное время подтверждает администратор.

## POST /requests/status

Передайте JSON с одним полем `key` из предыдущего ответа. Сервер вернёт статус заявки, услугу, запрошенные дату и время, фактическое время при подтверждении, статус заказа и текст ответа администратора. Поля `assigned_day`, `assigned_start` и `order_status` до подтверждения равны `null`. Телефон и имя в ответ не включаются.

## Ошибки

Ответ с ошибкой содержит поле `error` с пояснением. Например, запрос `GET /api/v1/availability?duration=15` возвращает код 400. Для неизвестного пути GET код 404, для GET вместо POST код 405, для неверного типа содержимого POST код 415. Сервер разрешает запросы браузера только с адреса самого сайта. Административные маршруты требуют отдельного входа.
