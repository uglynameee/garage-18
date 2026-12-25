const main = document.querySelector("main"),
  modal = document.querySelector("dialog");
const pages = [
  "Расписание",
  "Заказы",
  "Автомобили",
  "Склад",
  "Услуги",
  "Отчёты",
  "Заявки",
];
const statuses = ["Запись", "В работе", "Готов", "Выдан", "Отменён"];
const rub = (n) => n.toLocaleString("ru-RU") + " ₽";
const clock = (n) =>
  String(Math.floor(n / 60)).padStart(2, "0") + ":" + (n % 60 ? "30" : "00");
const fmt = (d) => d.split("-").reverse().join(".");
const esc = (v) =>
  String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const car = (r) => esc(r.make + " " + r.model);
const badge = (r) =>
  '<span class="tag s' +
  statuses.indexOf(r.status) +
  '">' +
  r.status +
  "</span>";
const btn = (label, fn, cls = "") =>
  `<button class="${cls}" onclick="${fn}">${label}</button>`;
const action = (label, fn) => btn(label, fn, "primary");
const table = (heads, rows) =>
  `<div class="scroll"><table><thead><tr>${heads
    .split("|")
    .map((h) => "<th>" + h + "</th>")
    .join(
      "",
    )}</tr></thead><tbody>${rows.join("")}</tbody></table>${rows.length ? "" : "<p>Нет записей</p>"}</div>`;
const row = (cells, fn = "") =>
  `<tr ${fn ? 'class="link" onclick="' + fn + '"' : ""}>${cells.map((c) => "<td>" + c + "</td>").join("")}</tr>`;
const panel = (title, body, extra = "") =>
  `<section><div class="bar"><h2>${title}</h2>${extra}</div>${body}</section>`;
const stats = (items) =>
  '<div class="stats">' +
  items
    .map(
      ([a, b], i) =>
        `<article><span><b class="dot s${i}"></b>${a}</span><strong>${b}</strong></article>`,
    )
    .join("") +
  "</div>";
let data,
  day,
  page = 0,
  timer;
async function load() {
  const response = await fetch("/api");
  if (response.status === 401) {
    location.replace("/#login");
    return;
  }
  data = await response.json();
  data.loadedAt = Date.now();
  day = day || data.today;
  render(page);
}
function shift(n) {
  const d = new Date(day);
  d.setUTCDate(d.getUTCDate() + n);
  day = d.toISOString().slice(0, 10);
  render(0);
}
function render(i) {
  page = i;
  navigation();
  let content = "",
    top =
      '<div class="tools reception">' +
      btn("Принять на месте", "intake()") +
      action("＋ Новая запись", "book()") +
      "</div>";
  if (i === 6) {
    top = btn("Обновить заявки", "load()");
    content = queue();
  }
  const list = data.tickets.filter(
    (r) => r.day === day && r.status !== "Отменён",
  );
  if (i === 0) {
    const controls =
      btn("Сегодня", "day=data.today;render(0)") +
      btn("‹", "shift(-1)") +
      `<input type="date" value="${day}" onchange="if(this.value){day=this.value;render(0)}">` +
      btn("›", "shift(1)");
    const lanes = data.bays
      .map(
        (b) =>
          `<div class="lane"><b>${b.name}</b><div class="track">${list
            .filter((r) => r.bay_id === b.id)
            .map(
              (r) =>
                `<button onclick="ticket(${r.id})" class="slot s${statuses.indexOf(r.status)}" style="left:${(r.start - 540) / 6}%;width:calc(${(r.finish - r.start) / 6}% - 5px)" title="${clock(r.start)}–${clock(r.finish)} · ${car(r)} · ${esc(r.work)} · ${r.status}"><b>${car(r)}</b><small>${esc(r.work)}</small></button>`,
            )
            .join("")}</div></div>`,
      )
      .join("");
    content = stats([
      ["Всего записей", list.length],
      ["В работе", list.filter((r) => r.status === "В работе").length],
      ["К выдаче", list.filter((r) => r.status === "Готов").length],
      [
        "Оплачено за день",
        rub(
          data.cash_daily
            .filter((p) => p.day === day)
            .reduce((a, p) => a + p.received, 0),
        ),
      ],
    ]);
    content +=
      panel(
        "Загрузка постов",
        `<div class="scroll"><div class="grid"><div class="hours">${Array.from({ length: 11 }, (_, n) => "<span>" + clock(540 + n * 60) + "</span>").join("")}</div>${lanes}</div></div><div class="legend">${statuses
          .slice(0, 4)
          .map((s, k) => '<span><b class="dot s' + k + '"></b>' + s + "</span>")
          .join("")}</div>`,
        '<div class="tools">' + controls + "</div>",
      ) + panel("Заказ-наряды", orders(list), btn("Все заказы →", "render(1)"));
  }
  const search =
    '<input placeholder="Поиск по таблице" oninput="filterRows(this.value)">';
  if (i === 1)
    content = panel("Все заказ-наряды", orders(data.tickets), search);
  if (i === 2) {
    top = action("＋ Автомобиль", "newCar()");
    content = panel(
      "Клиенты и машины",
      table(
        "Автомобиль|Госномер|Владелец|Телефон|Заказы",
        data.fleet.map((r) =>
          row(
            [car(r), esc(r.plate), esc(r.client), "+" + r.phone, "История →"],
            "vehicle(" + r.id + ")",
          ),
        ),
      ),
      search,
    );
  }
  if (i === 3) {
    top = action("＋ Поставка", "receipt()");
    content = panel(
      "Запчасти",
      table(
        "Артикул|Наименование|Цена продажи|Минимум|Остаток",
        data.inventory.map((r) =>
          row([
            esc(r.sku),
            esc(r.name),
            rub(r.price),
            r.minimum,
            r.stock +
              " шт. " +
              (r.stock <= r.minimum
                ? '<span class="tag s1">Докупить</span>'
                : ""),
          ]),
        ),
      ),
      search,
    );
  }
  if (i === 4) {
    top = "";
    content = panel(
      "Прайс-лист",
      table(
        "Услуга|Цена|",
        data.services.map((r) =>
          row([
            esc(r.name),
            rub(r.price),
            btn("Изменить", "price(" + r.id + ")"),
          ]),
        ),
      ),
    );
  }
  if (i === 5) {
    top = "";
    const done = data.tickets.filter((r) => r.status === "Выдан");
    const sum = (arr, key) => arr.reduce((s, r) => s + r[key], 0);
    content = stats([
      ["Выдано машин", done.length],
      ["Средний чек", rub(Math.round(sum(done, "total") / (done.length || 1)))],
      [
        "Долг по готовым",
        rub(
          sum(
            data.tickets.filter((r) => r.status === "Готов"),
            "debt",
          ),
        ),
      ],
      ["Всего оплат", rub(sum(data.payments, "amount"))],
    ]);
    content += panel(
      "Выданные заказы по мастерам",
      table(
        "Мастер|Заказы|Работы|Запчасти|Сумма",
        data.performance.map((m) =>
          row([
            esc(m.name),
            m.completed,
            rub(m.labor),
            rub(m.materials),
            rub(m.revenue),
          ]),
        ),
      ),
    );
    content += panel(
      "Поступления по дням",
      table(
        "Дата|Способ|Платежи|Сумма",
        data.cash_daily
          .slice()
          .reverse()
          .map((r) =>
            row([fmt(r.day), r.method, r.transactions_count, rub(r.received)]),
          ),
      ),
    );
  }
  main.innerHTML = `<div class="bar title"><h1>${pages[i]}</h1>${top}</div>${content}`;
}
function filterRows(q) {
  document
    .querySelectorAll("main tbody tr")
    .forEach(
      (r) =>
        (r.hidden = !r.textContent
          .toLowerCase()
          .includes(q.trim().toLowerCase())),
    );
}
function orders(list) {
  return table(
    "№|Дата и время|Автомобиль|Работы|Мастер|Статус|Сумма",
    list.map((r) =>
      row(
        [
          "#" + r.id,
          fmt(r.day) + " · " + clock(r.start),
          "<b>" + car(r) + "</b><small>" + esc(r.plate) + "</small>",
          esc(r.work),
          esc(r.mechanic),
          badge(r),
          rub(r.total),
        ],
        "ticket(" + r.id + ")",
      ),
    ),
  );
}
function show(title, html) {
  modal.innerHTML =
    '<div class="bar"><h2>' +
    title +
    "</h2>" +
    btn("×", "modal.close()") +
    "</div>" +
    html;
  if (!modal.open) modal.showModal();
  modal.scrollTop = 0;
}
function vehicle(id) {
  const r = data.fleet.find((x) => x.id === id);
  show(
    car(r) + " · " + esc(r.plate),
    "<p>" +
      esc(r.client) +
      " · +" +
      r.phone +
      " · VIN " +
      esc(r.vin || "—") +
      "</p>" +
      action("Записать", "book(" + id + ")") +
      orders(data.tickets.filter((x) => x.car_id === id)),
  );
}
const input = (title, name, type = "text", attrs = "required") =>
  `<label>${title}<input type="${type}" name="${name}" ${attrs}></label>`;
const num = (title, name, value = 1) =>
  input(title, name, "number", 'min="1" required value="' + value + '"');
const select = (
  title,
  name,
  items,
  fn = (r) => esc(r.name),
  val = null,
  extra = "",
) =>
  `<label>${title}<select name="${name}" ${extra}>${items.map((r) => `<option value="${r.id}" ${r.id === val ? "selected" : ""}>${fn(r)}</option>`).join("")}</select></label>`;
const form = (op, fields, label, oid = 0) =>
  `<form onsubmit="submitForm(event,'${op}',${oid})">${fields}<button class="primary">${label}</button></form>`;
const service = () =>
  select(
    "Услуга",
    "service",
    data.services,
    (r) => esc(r.name) + " · " + rub(r.price),
  );
function newCar() {
  show(
    "Добавить автомобиль",
    form(
      "car",
      select(
        "Владелец",
        "client",
        [{ id: 0, name: "Новый клиент" }, ...data.clients],
        (r) => esc(r.name) + (r.phone ? " · +" + r.phone : ""),
        0,
        "onchange=\"this.form.querySelector('fieldset').hidden=this.value!=0\"",
      ) +
        "<fieldset>" +
        input("Имя и фамилия", "name", "text", "") +
        input("Телефон", "phone", "tel", 'placeholder="+7"') +
        "</fieldset>" +
        input("Марка", "make") +
        input("Модель", "model") +
        input("Госномер", "plate") +
        input("VIN, если известен", "vin", "text", 'maxlength="17"'),
      "Сохранить",
    ),
  );
}
function book(id) {
  const slots = Array.from({ length: 20 }, (_, i) => ({ id: 540 + i * 30 }));
  show(
    "Новая запись",
    btn("＋ Добавить автомобиль", "newCar()") +
      form(
        "book",
        select(
          "Автомобиль",
          "car",
          data.fleet,
          (r) => car(r) + " · " + esc(r.plate),
          id,
        ) +
          service() +
          input(
            "Дата",
            "day",
            "date",
            `required min="${data.today}" value="${day < data.today ? data.today : day}"`,
          ) +
          select("Начало", "start", slots, (r) => clock(r.id)) +
          select(
            "Длительность",
            "duration",
            slots.map((r) => ({ id: r.id - 510 })),
            (r) => r.id + " мин",
            60,
          ) +
          select("Пост", "bay", data.bays) +
          select("Мастер", "master", data.mechanics) +
          input("Комментарий", "note", "text", 'maxlength="250"'),
        "Записать",
      ),
  );
}
function receipt() {
  show(
    "Поставка",
    form(
      "receipt",
      select("Поставщик", "supplier", data.suppliers) +
        select(
          "Запчасть",
          "part",
          [...data.inventory, { id: 0, name: "＋ Новая позиция" }],
          (r) => esc(r.name),
          null,
          "onchange=\"this.form.querySelector('fieldset').disabled=this.form.querySelector('fieldset').hidden=this.value!=0\"",
        ) +
        "<fieldset hidden disabled>" +
        input("Артикул", "sku") +
        input("Название", "name") +
        num("Цена продажи", "price") +
        num("Минимальный остаток", "minimum") +
        "</fieldset>" +
        num("Количество", "qty") +
        num("Закупочная цена за штуку", "cost"),
      "Принять",
    ),
  );
}
function price(id) {
  let s = data.services.find((x) => x.id === id);
  show(
    esc(s.name),
    form(
      "price",
      '<input type="hidden" name="service" value="' +
        id +
        '">' +
        num("Новая цена, ₽", "price", s.price),
      "Сохранить",
    ),
  );
}
function ticket(id) {
  const r = data.tickets.find((x) => x.id === id),
    s = statuses.indexOf(r.status);
  const lines = (key) => data[key].filter((x) => x.order_id === id);
  let html = `<p>${badge(r)} &nbsp; ${fmt(r.day)} · ${clock(r.start)}–${clock(r.finish)} · ${r.bay} · ${esc(r.mechanic)}</p><h3>${car(r)} · ${esc(r.plate)}</h3><p>${esc(r.client)} · +${r.phone}<br>${esc(r.complaint)}</p>`;
  const source = data.inbox.find((x) => x.order_id === id);
  if (source) html += "<p>Запись с сайта · Заявка № " + source.id + "</p>";
  html += table("Работы и детали|Кол-во|Сумма", [
    ...lines("jobs").map((j) =>
      row([
        esc(data.services.find((x) => x.id === j.service_id).name),
        1,
        rub(j.price),
      ]),
    ),
    ...lines("used_parts").map((j) =>
      row([
        esc(data.inventory.find((x) => x.id === j.part_id).name),
        j.qty,
        rub(j.price * j.qty),
      ]),
    ),
  ]);
  if (s !== 4)
    html +=
      "<h3>Итого " + rub(r.total) + " · Осталось " + rub(r.debt) + "</h3>";
  if (s < 2) html += form("job", service(), "Добавить работу", id);
  if (s === 1)
    html += form(
      "use",
      select(
        "Запчасть",
        "part",
        data.inventory,
        (p) => esc(p.name) + " · " + p.stock + " шт. · " + rub(p.price),
      ) + num("Штук", "qty"),
      "Списать",
      id,
    );
  html += lines("payments")
    .map(
      (p) =>
        "<p>" +
        p.stamp +
        " · " +
        esc(p.method) +
        " · " +
        rub(p.amount) +
        "</p>",
    )
    .join("");
  if (s === 2 && r.debt)
    html += form(
      "pay",
      num("Сумма", "amount", r.debt) +
        '<label>Способ<select name="method"><option>Карта</option><option>Наличные</option><option>СБП</option></select></label>',
      "Оплатить",
      id,
    );
  const move = (label, k) =>
    form(
      "status",
      '<input type="hidden" name="status" value="' + statuses[k] + '">',
      label,
      id,
    );
  if (s < 2 || (s === 2 && !r.debt))
    html += move(
      ["Начать ремонт", "Завершить ремонт", "Выдать автомобиль"][s],
      s + 1,
    );
  if (s === 0) html += move("Отменить запись", 4);
  html +=
    "<details><summary>История статусов</summary>" +
    lines("history")
      .map((h) => "<p>" + h.stamp + " · " + h.status + "</p>")
      .join("") +
    "</details>";
  show("Заказ-наряд № " + id, html);
}
async function submitForm(e, action, oid) {
  e.preventDefault();
  if (
    ["use", "pay", "status", "receipt", "decline"].includes(action) &&
    !confirm("Подтвердить действие?")
  )
    return;
  const button = e.target.querySelector("button");
  button.disabled = true;
  try {
    const result = await (
      await fetch("/api", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          oid,
          ...Object.fromEntries(new FormData(e.target)),
        }),
      })
    ).json();
    if (result.error) return alert(result.error);
    if (["book", "walk", "approve"].includes(action))
      day = e.target.elements.day.value;
    if (action === "walk") page = 0;
    modal.close();
    await load();
    if (result.oid) ticket(result.oid);
    else if (action === "car") book(data.fleet.at(-1).id);
    else {
      clearTimeout(timer);
      toast.hidden = false;
      toast.textContent = "Сохранено";
      timer = setTimeout(() => (toast.hidden = true), 1800);
    }
  } catch (err) {
    alert("Проверьте соединение и обновите страницу");
  } finally {
    button.disabled = false;
  }
}
function navigation() {
  const count = data.inbox.filter((r) => r.status === "Новая").length;
  document.querySelector("nav").innerHTML = [0, 6, 1, 2, 3, 4, 5]
    .map((j) =>
      btn(
        pages[j] +
          (j === 6 && count ? ' <b class="count">' + count + "</b>" : ""),
        "render(" + j + ")",
        j === page ? "active" : "",
      ),
    )
    .join("");
}
function queue() {
  const section = (title, rows) =>
    panel(
      title,
      rows.length
        ? table(
            "Номер|Клиент|Машина|Услуга|Время клиента|Статус|",
            rows.map((r) =>
              row(
                [
                  "№ " + r.id + "<small>" + esc(r.created) + "</small>",
                  esc(r.name) + "<small>+" + r.phone + "</small>",
                  car(r) + "<small>" + esc(r.plate) + "</small>",
                  esc(r.service),
                  fmt(r.day) + " · " + clock(r.start),
                  '<span class="tag ' +
                    (r.order_id ? "s2" : r.status === "Новая" ? "s1" : "s3") +
                    '">' +
                    r.status +
                    "</span>",
                  r.status === "Новая" ? "Разобрать →" : "Открыть →",
                ],
                "intake(" + r.id + ")",
              ),
            ),
          )
        : '<p class="empty">Здесь пока нет заявок.</p>',
    );
  return (
    section(
      "Ожидают решения",
      data.inbox.filter((r) => r.status === "Новая"),
    ) +
    section(
      "Обработанные",
      data.inbox.filter((r) => r.status !== "Новая"),
    )
  );
}
function intake(id = 0) {
  const r = data.inbox.find((x) => x.id === id);
  const original = r
    ? "<p>" +
      esc(r.name) +
      " · +" +
      r.phone +
      " · " +
      car(r) +
      " " +
      esc(r.plate) +
      "<br>" +
      esc(r.service) +
      " · " +
      fmt(r.day) +
      " в " +
      clock(r.start) +
      "<br>" +
      esc(r.note) +
      "</p>" +
      (r.status === "Новая" && !r.plate
        ? "<p>Уточните госномер у клиента перед подтверждением.</p>"
        : "")
    : "";
  if (r && r.status !== "Новая") {
    show(
      "Заявка № " + id,
      original +
        "<p>" +
        r.status +
        " · " +
        r.decision_time +
        "</p>" +
        (r.order_id
          ? btn("Заказ-наряд № " + r.order_id, "ticket(" + r.order_id + ")")
          : "<p>" + esc(r.reply) + "</p>"),
    );
    return;
  }
  const dayValue = r && r.day >= data.today ? r.day : data.today;
  const slots = Array.from({ length: 20 }, (_, i) => ({ id: 540 + i * 30 }));
  const start = r
    ? r.start
    : Math.max(
        540,
        Math.min(
          1110,
          Math.floor(
            (data.minutes + (Date.now() - data.loadedAt) / 60000) / 30,
          ) * 30,
        ),
      );
  const textField = (label, key, attrs = "") =>
    input(
      label,
      key,
      "text",
      'required maxlength="60" value="' + esc(r?.[key]) + '" ' + attrs,
    );
  const fields =
    '<input type="hidden" name="rid" value="' +
    id +
    '">' +
    (r
      ? ""
      : select(
          "Из базы",
          "existing",
          [{ id: 0 }, ...data.fleet],
          (v) =>
            v.id
              ? car(v) + " · " + esc(v.plate) + " · " + esc(v.client)
              : "Новая машина",
          0,
          'onchange="fillCar(this.form,+this.value)"',
        )) +
    textField("Имя", "name", 'minlength="2"') +
    textField("Телефон", "phone") +
    "<fieldset>" +
    textField("Марка", "make") +
    textField("Модель", "model") +
    textField("Госномер", "plate", 'placeholder="А123ВС18"') +
    "</fieldset>" +
    select(
      "Работа",
      "service",
      data.services,
      (s) => esc(s.name) + " · " + rub(s.price),
      r?.service_id,
    ) +
    input(
      "Дата",
      "day",
      "date",
      'value="' +
        dayValue +
        '" min="' +
        data.today +
        '" required ' +
        (r ? "" : "readonly"),
    ) +
    "<fieldset>" +
    select("Начало", "start", slots, (t) => clock(t.id), start) +
    select(
      "Длительность",
      "duration",
      slots.map((t) => ({ id: t.id - 510 })),
      (t) => t.id + " мин",
      start === 1110 ? 30 : 60,
    ) +
    "</fieldset>" +
    select("Пост", "bay", data.bays) +
    select("Мастер", "master", data.mechanics) +
    '<div class="availability"></div><label class="note">Комментарий для мастера<textarea name="note" maxlength="500" rows="2">' +
    esc(r?.note) +
    "</textarea></label>";
  let content =
    original +
    form(
      r ? "approve" : "walk",
      fields,
      r ? "Подтвердить и записать" : "Принять в работу",
    );
  if (r)
    content +=
      "<details><summary>Отклонить заявку</summary>" +
      form(
        "decline",
        '<input type="hidden" name="rid" value="' +
          id +
          '">' +
          input(
            "Причина для клиента",
            "reply",
            "text",
            'required maxlength="250"',
          ),
        "Отклонить",
      ) +
      "</details>";
  show(r ? "Заявка № " + id : "Приём без записи", content);
  const f = modal.querySelector("form");
  f.elements.namedItem("name").maxLength = 80;
  f.addEventListener("change", (e) => {
    if (
      [
        "start",
        "duration",
        "day",
        "existing",
        "plate",
        "master",
        "bay",
      ].includes(e.target.name)
    )
      checkSlot(
        f,
        ["start", "duration", "day", "existing", "plate"].includes(
          e.target.name,
        ),
      );
  });
  checkSlot(f, true, !r);
}
function fillCar(f, id) {
  const record = data.fleet.find((r) => r.id === id);
  for (const key of ["name", "phone", "plate", "make", "model"])
    f.elements.namedItem(key).value =
      record?.[key === "name" ? "client" : key] || "";
}
function checkSlot(f, choose, findNext = false) {
  const el = f.elements;
  const message = f.querySelector(".availability");
  const duration = +el.duration.value;
  const plate = el.plate.value.toUpperCase().replace(/[\s-]/g, "");
  const active = data.tickets.filter(
    (t) => t.day === el.day.value && t.status !== "Отменён",
  );
  function free(start) {
    const intersect = active.filter(
      (t) => t.start < start + duration && t.finish > start,
    );
    if (start + duration > 1140 || intersect.some((t) => t.plate === plate))
      return null;
    const bays = data.bays.filter(
      (b) => !intersect.some((t) => t.bay_id === b.id),
    );
    const masters = data.mechanics.filter(
      (m) => !intersect.some((t) => t.mechanic_id === m.id),
    );
    return bays.length && masters.length ? { bays, masters } : null;
  }
  let slot = free(+el.start.value);
  if (!slot && findNext) {
    for (let n = +el.start.value + 30; n + duration <= 1140; n += 30) {
      slot = free(n);
      if (slot) {
        el.start.value = n;
        break;
      }
    }
  }
  if (slot && choose) {
    el.bay.value = slot.bays[0].id;
    el.master.value = slot.masters[0].id;
  }
  const ok =
    slot &&
    slot.bays.some((b) => b.id === +el.bay.value) &&
    slot.masters.some((m) => m.id === +el.master.value);
  message.textContent = ok
    ? "Свободно · " +
      clock(+el.start.value) +
      " – " +
      clock(+el.start.value + duration)
    : slot
      ? "Пост или мастер занят. Выберите другой вариант."
      : "Нет подходящего места. Измените время или длительность.";
  message.classList.toggle("busy", !ok);
  f.querySelector("button").disabled = !ok;
}
async function refreshInbox() {
  if (!data || document.hidden || modal.open) return;
  try {
    const res = await fetch("/api/inbox");
    if (res.status === 401) {
      location.replace("/#login");
      return;
    }
    if (!res.ok) return;
    const queue = await res.json();
    if (JSON.stringify(data.inbox) !== JSON.stringify(queue)) {
      await load();
    }
  } catch {}
}
document.getElementById("logout").onclick = async () => {
  const res = await fetch("/logout", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  if (res.ok) location.replace("/");
};
window.addEventListener("pageshow", (e) => {
  if (e.persisted) location.reload();
});
window.addEventListener("focus", refreshInbox);
setInterval(refreshInbox, 5000);
load();
