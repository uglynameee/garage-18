-- 1. В какие дни и каким способом платили
SELECT * FROM cash_daily ORDER BY day DESC, method;

-- 2. Загрузка и выручка мастеров, включая мастеров без выданных заказов
SELECT *, dense_rank() OVER(ORDER BY revenue DESC) AS place FROM performance;

-- 3. Что пора заказать
SELECT sku,name,stock,minimum,minimum+1-stock AS to_buy
FROM inventory WHERE stock<=minimum ORDER BY to_buy DESC;

-- 4. Машины, готовые к выдаче, с неоплаченным остатком
SELECT id,plate,client,phone,total,paid,debt
FROM tickets WHERE status='Готов' AND debt>0;

-- 5. Повторные обращения
SELECT client,phone,count(*) AS visits,sum(total) AS spent
FROM tickets WHERE status='Выдан'
GROUP BY phone,client HAVING count(*)>1 ORDER BY spent DESC;

-- 6. Самые востребованные работы
SELECT s.name,count(*) AS times_done,sum(j.price) AS revenue
FROM jobs j JOIN services s ON s.id=j.service_id
JOIN orders o ON o.id=j.order_id WHERE o.status='Выдан'
GROUP BY s.id,s.name ORDER BY times_done DESC;

-- 7. История ремонта конкретной машины
SELECT day,plate,work,mechanic,total,status FROM tickets
WHERE plate='А143КМ18' ORDER BY day DESC;

-- 8. Плановая загрузка постов в процентах за последний день расписания
SELECT b.name,round(coalesce(sum(o.finish-o.start),0)*100.0/600,1) AS percent_busy
FROM bays b LEFT JOIN orders o ON b.id=o.bay_id
 AND o.day=(SELECT max(day) FROM orders) AND o.status!='Отменён'
GROUP BY b.id,b.name;

-- 9. Накопительная сумма поступлений
WITH daily AS (SELECT day,sum(received) AS amount FROM cash_daily GROUP BY day)
SELECT day,amount,sum(amount) OVER(ORDER BY day) AS running_total FROM daily;

-- 10. Услуги, которые пока никто не заказывал
SELECT name FROM services s WHERE NOT EXISTS
(SELECT 1 FROM jobs j JOIN orders o ON o.id=j.order_id
 WHERE j.service_id=s.id AND o.status!='Отменён');

-- 11. Необработанные заявки с сайта в порядке желаемого визита
SELECT id, name, phone, make, model, service, day,
       printf('%02d:%02d', start/60, start%60) AS requested_time
FROM inbox WHERE status='Новая' ORDER BY day,start;

-- 12. Сколько заявок дошло до записи и до выдачи автомобиля
SELECT service, count(*) AS received, sum(status='Подтверждена') AS approved,
       sum(status='Отклонена') AS rejected, sum(status='Новая') AS pending,
       sum(CASE WHEN order_status='Выдан' THEN 1 ELSE 0 END) AS completed
FROM inbox GROUP BY service_id,service ORDER BY received DESC;
