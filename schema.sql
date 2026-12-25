PRAGMA foreign_keys=ON;
-- Время местное, деньги в целых рублях
CREATE TABLE clients(id INTEGER PRIMARY KEY, name TEXT NOT NULL CHECK(length(trim(name))>1), phone TEXT NOT NULL UNIQUE CHECK(length(phone)=11 AND phone NOT GLOB '*[^0-9]*')) STRICT;
CREATE TABLE makes(id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL) STRICT;
CREATE TABLE models(id INTEGER PRIMARY KEY, make_id INTEGER NOT NULL REFERENCES makes, name TEXT NOT NULL, UNIQUE(make_id,name)) STRICT;
CREATE TABLE cars(id INTEGER PRIMARY KEY, client_id INTEGER NOT NULL REFERENCES clients, model_id INTEGER NOT NULL REFERENCES models, plate TEXT UNIQUE NOT NULL CHECK(length(plate) BETWEEN 5 AND 12), vin TEXT UNIQUE CHECK(length(vin)=17)) STRICT;
CREATE TABLE mechanics(id INTEGER PRIMARY KEY, name TEXT NOT NULL, specialty TEXT NOT NULL) STRICT;
CREATE TABLE bays(id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL) STRICT;
CREATE TABLE categories(id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL) STRICT;
CREATE TABLE services(id INTEGER PRIMARY KEY, category_id INTEGER NOT NULL REFERENCES categories, name TEXT UNIQUE NOT NULL, price INTEGER NOT NULL CHECK(price>0)) STRICT;
CREATE TABLE parts(id INTEGER PRIMARY KEY, sku TEXT UNIQUE NOT NULL, name TEXT NOT NULL, price INTEGER NOT NULL CHECK(price>0), minimum INTEGER NOT NULL CHECK(minimum>=0)) STRICT;
CREATE TABLE suppliers(id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL) STRICT;
CREATE TABLE receipts(id INTEGER PRIMARY KEY, supplier_id INTEGER NOT NULL REFERENCES suppliers, part_id INTEGER NOT NULL REFERENCES parts, qty INTEGER NOT NULL CHECK(qty>0), cost INTEGER NOT NULL CHECK(cost>0), stamp TEXT NOT NULL DEFAULT(datetime('now','+4 hours'))) STRICT;
CREATE TABLE orders(
 id INTEGER PRIMARY KEY, car_id INTEGER NOT NULL REFERENCES cars, bay_id INTEGER NOT NULL REFERENCES bays,
 mechanic_id INTEGER NOT NULL REFERENCES mechanics, day TEXT NOT NULL CHECK(date(day,'+0 days') IS day AND length(day)=10),
 start INTEGER NOT NULL CHECK(start>=540 AND start%30=0), finish INTEGER NOT NULL CHECK(finish<=1140 AND finish%30=0 AND finish>start),
 complaint TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'Запись' CHECK(status IN ('Запись','В работе','Готов','Выдан','Отменён'))) STRICT;
CREATE TABLE jobs(order_id INTEGER NOT NULL REFERENCES orders,service_id INTEGER NOT NULL REFERENCES services,price INTEGER NOT NULL CHECK(price>0),PRIMARY KEY(order_id,service_id)) STRICT;
CREATE TABLE used_parts(id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders, part_id INTEGER NOT NULL REFERENCES parts, qty INTEGER NOT NULL CHECK(qty>0), price INTEGER NOT NULL CHECK(price>0)) STRICT;
CREATE TABLE payments(id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders, amount INTEGER NOT NULL CHECK(amount>0), method TEXT NOT NULL CHECK(method IN ('Карта','Наличные','СБП')),stamp TEXT NOT NULL DEFAULT(datetime('now','+4 hours'))) STRICT;
CREATE TABLE history(id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders,status TEXT NOT NULL, stamp TEXT NOT NULL DEFAULT(datetime('now','+4 hours'))) STRICT;
CREATE INDEX schedule ON orders(day,start,finish);
CREATE INDEX vehicle_history ON orders(car_id,day);
CREATE INDEX incoming ON receipts(part_id);
CREATE INDEX outgoing ON used_parts(part_id);
CREATE INDEX issued ON used_parts(order_id);
CREATE INDEX paid ON payments(order_id);
CREATE INDEX events ON history(order_id);
CREATE VIEW fleet AS SELECT c.*,a.name client,a.phone,b.name make,m.name model FROM cars c JOIN clients a ON a.id=c.client_id JOIN models m ON m.id=c.model_id JOIN makes b ON b.id=m.make_id;
CREATE VIEW inventory AS SELECT p.*,coalesce((SELECT sum(qty) FROM receipts WHERE part_id=p.id),0)-coalesce((SELECT sum(qty) FROM used_parts WHERE part_id=p.id),0) stock FROM parts p;
-- Раздельные суммы исключают размножение строк при нескольких работах и платежах
CREATE VIEW totals AS SELECT id,
 coalesce((SELECT sum(price) FROM jobs WHERE order_id=o.id),0) labor,
 coalesce((SELECT sum(price*qty) FROM used_parts WHERE order_id=o.id),0) materials,
 coalesce((SELECT sum(amount) FROM payments WHERE order_id=o.id),0) paid FROM orders o;
CREATE VIEW tickets AS SELECT o.*,f.client,f.phone,f.make,f.model,f.plate,b.name bay,m.name mechanic,t.labor,t.materials,t.paid,
 CASE WHEN status='Отменён' THEN 0 ELSE labor+materials END total,
 CASE WHEN status='Отменён' THEN 0 ELSE labor+materials-paid END debt,
 (SELECT group_concat(s.name,', ') FROM jobs j JOIN services s ON s.id=j.service_id WHERE j.order_id=o.id) work
 FROM orders o JOIN fleet f ON f.id=o.car_id JOIN bays b ON b.id=o.bay_id JOIN mechanics m ON m.id=o.mechanic_id JOIN totals t ON t.id=o.id;
CREATE TRIGGER reserve BEFORE INSERT ON orders BEGIN
 SELECT CASE WHEN NEW.status!='Запись' THEN raise(ABORT,'Начальный статус — Запись') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM orders WHERE day=NEW.day AND status!='Отменён' AND start<NEW.finish AND finish>NEW.start AND (bay_id=NEW.bay_id OR mechanic_id=NEW.mechanic_id OR car_id=NEW.car_id)) THEN raise(ABORT,'Пост, мастер или автомобиль уже занят в этот интервал') END;
END;
CREATE TRIGGER fixed BEFORE UPDATE OF id,day,start,finish,car_id,bay_id,mechanic_id ON orders BEGIN SELECT raise(ABORT,'Для переноса отмените запись и создайте новую'); END;
CREATE TRIGGER transition BEFORE UPDATE OF status ON orders BEGIN
 SELECT CASE WHEN NOT ((OLD.status='Запись' AND NEW.status IN ('В работе','Отменён')) OR (OLD.status='В работе' AND NEW.status='Готов') OR (OLD.status='Готов' AND NEW.status='Выдан')) THEN raise(ABORT,'Недопустимый переход статуса') END;
 SELECT CASE WHEN NEW.status='В работе' AND NOT EXISTS(SELECT 1 FROM jobs WHERE order_id=OLD.id) THEN raise(ABORT,'Добавьте работу') END;
 SELECT CASE WHEN NEW.status='Выдан' AND (SELECT debt FROM tickets WHERE id=OLD.id)>0 THEN raise(ABORT,'Сначала погасите остаток') END;
END;
CREATE TRIGGER created AFTER INSERT ON orders BEGIN INSERT INTO history(order_id,status) VALUES(NEW.id,NEW.status); END;
CREATE TRIGGER changed AFTER UPDATE OF status ON orders BEGIN INSERT INTO history(order_id,status) VALUES(NEW.id,NEW.status); END;
CREATE TRIGGER check_job BEFORE INSERT ON jobs WHEN (SELECT status FROM orders WHERE id=NEW.order_id) NOT IN ('Запись','В работе') BEGIN SELECT raise(ABORT,'Состав заказа зафиксирован'); END;
CREATE TRIGGER consume BEFORE INSERT ON used_parts BEGIN
 SELECT CASE WHEN (SELECT status FROM orders WHERE id=NEW.order_id)!='В работе' THEN raise(ABORT,'Списание доступно только во время ремонта') END;
 SELECT CASE WHEN NEW.qty>(SELECT stock FROM inventory WHERE id=NEW.part_id) THEN raise(ABORT,'Недостаточно на складе') END;
END;
CREATE TRIGGER collect BEFORE INSERT ON payments BEGIN
 SELECT CASE WHEN (SELECT status FROM orders WHERE id=NEW.order_id)!='Готов' THEN raise(ABORT,'Оплата доступна после завершения ремонта') END;
 SELECT CASE WHEN NEW.amount>(SELECT debt FROM tickets WHERE id=NEW.order_id) THEN raise(ABORT,'Сумма превышает остаток') END;
END;
CREATE TRIGGER lock_jobs_UPDATE BEFORE UPDATE ON jobs BEGIN SELECT raise(ABORT,'Записи журнала неизменяемы'); END;
CREATE TRIGGER lock_jobs_DELETE BEFORE DELETE ON jobs BEGIN SELECT raise(ABORT,'Записи журнала неизменяемы'); END;
CREATE TRIGGER lock_used_parts_UPDATE BEFORE UPDATE ON used_parts BEGIN SELECT raise(ABORT,'Записи журнала неизменяемы'); END;
CREATE TRIGGER lock_used_parts_DELETE BEFORE DELETE ON used_parts BEGIN SELECT raise(ABORT,'Записи журнала неизменяемы'); END;
CREATE TRIGGER lock_receipts_UPDATE BEFORE UPDATE ON receipts BEGIN SELECT raise(ABORT,'Записи журнала неизменяемы'); END;
CREATE TRIGGER lock_receipts_DELETE BEFORE DELETE ON receipts BEGIN SELECT raise(ABORT,'Записи журнала неизменяемы'); END;
CREATE TRIGGER lock_payments_UPDATE BEFORE UPDATE ON payments BEGIN SELECT raise(ABORT,'Записи журнала неизменяемы'); END;
CREATE TRIGGER lock_payments_DELETE BEFORE DELETE ON payments BEGIN SELECT raise(ABORT,'Записи журнала неизменяемы'); END;
CREATE TRIGGER lock_history_UPDATE BEFORE UPDATE ON history BEGIN SELECT raise(ABORT,'Записи журнала неизменяемы'); END;
CREATE TRIGGER lock_history_DELETE BEFORE DELETE ON history BEGIN SELECT raise(ABORT,'Записи журнала неизменяемы'); END;

-- В отчёте участвуют только выданные машины.
CREATE VIEW performance AS
 SELECT m.id, m.name, count(t.id) AS completed,
        coalesce(sum(t.labor),0) AS labor,
        coalesce(sum(t.materials),0) AS materials,
        coalesce(sum(t.total),0) AS revenue
 FROM mechanics m LEFT JOIN tickets t ON m.id=t.mechanic_id AND t.status='Выдан'
 GROUP BY m.id,m.name;
CREATE VIEW cash_daily AS
 SELECT date(stamp) AS day, method, count(*) AS transactions_count, sum(amount) AS received
 FROM payments GROUP BY date(stamp),method;

-- Версия 2. Заявки до подтверждения не занимают пост.
CREATE TABLE requests (
    id INTEGER PRIMARY KEY,
    access_key TEXT NOT NULL UNIQUE,
    created TEXT NOT NULL DEFAULT (datetime('now','+4 hours')),
    name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 2 AND 80),
    phone TEXT NOT NULL CHECK(length(phone)=11 AND phone NOT GLOB '*[^0-9]*'),
    make TEXT NOT NULL, model TEXT NOT NULL, plate TEXT NOT NULL DEFAULT '',
    service_id INTEGER NOT NULL REFERENCES services,
    day TEXT NOT NULL CHECK(length(day)=10 AND date(day,'+0 days') IS day),
    start INTEGER NOT NULL CHECK(start BETWEEN 540 AND 1110 AND start%30=0),
    note TEXT NOT NULL DEFAULT '' CHECK(length(note)<=500),
    status TEXT NOT NULL DEFAULT 'Новая' CHECK(status IN ('Новая','Подтверждена','Отклонена')),
    order_id INTEGER UNIQUE REFERENCES orders,
    decision_time TEXT,
    reply TEXT NOT NULL DEFAULT '',
    CHECK((status='Подтверждена')=(order_id IS NOT NULL)),
    CHECK((status='Новая')=(decision_time IS NULL))
) STRICT;
CREATE INDEX request_queue ON requests(status,created);
CREATE TRIGGER final_decision BEFORE UPDATE ON requests
WHEN OLD.status!='Новая'
BEGIN
    SELECT raise(ABORT,'Эту заявку уже обработали');
END;
CREATE VIEW inbox AS
SELECT r.id,r.created,r.name,r.phone,r.make,r.model,r.plate,r.service_id,s.name AS service,
       r.day,r.start,r.note,r.status,r.order_id,r.reply,r.decision_time,
       o.day AS assigned_day,o.start AS assigned_start,o.status AS order_status
FROM requests r JOIN services s ON s.id=r.service_id
LEFT JOIN orders o ON o.id=r.order_id;
PRAGMA user_version=2;
