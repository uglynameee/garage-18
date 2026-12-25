const $ = (s) => document.querySelector(s);
const all = (s) => Array.from(document.querySelectorAll(s));
const requestForm = $("#request"),
  fields = requestForm.elements;
let catalog,
  slide = 0;
function switchPhoto(n) {
  slide = (slide + n + 3) % 3;
  all(".pictures img").forEach((img, i) =>
    img.classList.toggle("selected", i === slide),
  );
  all(".lines i").forEach((item, i) =>
    item.classList.toggle("current", i === slide),
  );
  $(".pager b").textContent = "0" + (slide + 1);
}
$("#next").onclick = () => switchPhoto(1);
$("#prev").onclick = () => switchPhoto(-1);
$("#menu").onclick = () =>
  $("#menu").setAttribute("aria-expanded", $("nav").classList.toggle("open"));
$("nav").onclick = () => {
  $("nav").classList.remove("open");
  $("#menu").setAttribute("aria-expanded", "false");
};
all(".close").forEach((b) => (b.onclick = () => b.closest("dialog").close()));
$("#loginButton").onclick = () => $("#auth").showModal();
if (location.hash === "#login") $("#auth").showModal();

const icons = [
  '<path d="M5 10h13l5 4 5-6 2 2-6 12H5zM5 12H2v7h3M10 6h7m-3 0v4M28 22q-4 6 0 6t0-6Z"/>',
  '<circle cx="15" cy="17" r="12"/><circle cx="15" cy="17" r="5"/><path d="M20 3q10 3 10 13l-6 1q-1-7-7-8zM7 16h1m7 8v1m7-5h1"/>',
  '<rect x="3" y="5" width="26" height="19" rx="3"/><path d="M7 15h5l3-6 3 10 3-5h4M10 28h12M16 24v4"/>',
  '<circle cx="16" cy="16" r="13"/><circle cx="16" cy="16" r="8"/><circle cx="16" cy="16" r="2"/><path d="M16 8v6m-2 2-6-2m10 2 6-2m-9 4-4 4m6-4 4 4"/>',
  '<path d="m6 22 13-13 4 4-13 13zM4 23l5 5m-6 0 2-2m15-16 6-6 2 2-6 6M10 15l7 7m-5-10 8 8m-6-10 8 8"/>',
  '<rect x="3" y="4" width="7" height="24" rx="3"/><rect x="22" y="4" width="7" height="24" rx="3"/><path d="M10 16h12m-9-3 3 3-3 3M5 10h3m16 0h3m-22 12h3m16 0h3"/>',
  '<path d="M16 6v5m0 11v4M9 10h14m-14 3 14-2m-14 6 14-2m-14 6 14-2M9 22h14"/><circle cx="16" cy="4" r="2"/><circle cx="16" cy="28" r="2"/>',
  '<rect x="3" y="9" width="26" height="18" rx="2"/><path d="M7 9V5h5v4m8 0V5h5v4M7 18h6m-3-3v6m9-3h6"/>',
  '<path d="M20 4a8 8 0 0 0-9 10l-8 9a4 4 0 0 0 6 6l9-10a8 8 0 0 0 10-9l-6 5-5-5z"/><circle cx="7" cy="25" r="1"/>',
];
const timeLabel = (n) =>
  String(Math.floor(n / 60)).padStart(2, "0") + ":" + (n % 60 ? "30" : "00");
let timeRequest = 0;
async function times() {
  const seq = ++timeRequest;
  const previous = fields.start.value,
    day = fields.day.value;
  fields.start.replaceChildren(new Option("Загрузка…", ""));
  if (!day) {
    fields.start.replaceChildren(new Option("Выберите дату", ""));
    return;
  }
  try {
    const res = await fetch(
      "/api/v1/availability?duration=30&day=" + encodeURIComponent(day),
    );
    const result = await res.json();
    if (seq !== timeRequest) return;
    if (!res.ok) throw new Error(result.error);
    fields.start.replaceChildren(
      ...result.slots.map((slot) => new Option(slot.time, slot.start)),
    );
    if (!fields.start.length)
      fields.start.add(new Option("Нет мест в этот день", ""));
    else if (result.slots.some((s) => String(s.start) === previous))
      fields.start.value = previous;
  } catch {
    if (seq === timeRequest)
      fields.start.replaceChildren(new Option("Проверьте дату", ""));
  }
}
function resetDate() {
  const d = new Date(catalog.today);
  if (catalog.minutes >= 1110) d.setUTCDate(d.getUTCDate() + 1);
  fields.day.min = fields.day.value = d.toISOString().slice(0, 10);
  times();
}
async function loadPrices() {
  try {
    catalog = await (await fetch("/api/v1/services")).json();
    $("#prices").replaceChildren();
    fields.service.length = 1;
    for (const s of catalog.services) {
      const price = s.price.toLocaleString("ru-RU") + " ₽";
      fields.service.add(new Option(s.name + " · " + price, s.id));
      const b = document.createElement("button");
      b.className = "price";
      b.innerHTML =
        '<svg viewBox="0 0 32 32">' +
        (icons[s.id - 1] || icons[8]) +
        "</svg><div><b></b><span></span></div><em>→</em>";
      b.querySelector("b").textContent = s.name;
      b.querySelector("span").textContent = price;
      b.onclick = () => {
        fields.service.value = s.id;
        $("#booking").scrollIntoView();
        fields.namedItem("name").focus({ preventScroll: true });
      };
      $("#prices").append(b);
    }
    resetDate();
    fields.day.onchange = times;
    $("#request button").disabled = false;
  } catch {
    $("#prices").textContent = "Не удалось загрузить цены. Обновите страницу.";
  }
}
async function post(path, p) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(p),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Ошибка отправки");
  return data;
}
function sendForm(form, path, success) {
  form.onsubmit = async (e) => {
    e.preventDefault();
    const msg = form.querySelector(".error"),
      button = form.querySelector("button");
    msg.textContent = "";
    button.disabled = true;
    try {
      const result = await post(path, Object.fromEntries(new FormData(form)));
      success(result);
    } catch (err) {
      msg.textContent =
        err instanceof TypeError
          ? "Нет связи с сервером. Проверьте подключение."
          : err.message;
    } finally {
      button.disabled = false;
    }
  };
}
sendForm($("#login"), "/login", () => {
  location.replace("/admin");
});
let keys = [];
try {
  keys = JSON.parse(localStorage.getItem("garage18.requests") || "[]");
} catch {}
function myButtons() {
  all(".my").forEach((b) => {
    b.hidden = !keys.length;
    b.onclick = showStatus;
  });
}
myButtons();
sendForm(requestForm, "/api/v1/requests", (result) => {
  keys = [result.key, ...keys].slice(0, 20);
  let saved = true;
  try {
    localStorage.setItem("garage18.requests", JSON.stringify(keys));
  } catch {
    saved = false;
  }
  myButtons();
  const date = fields.day.value.split("-").reverse().join(".");
  $("#confirmation").replaceChildren();
  const text = document.createElement("p");
  text.textContent =
    "Заявка № " +
    result.id +
    " на " +
    date +
    " в " +
    timeLabel(+fields.start.value) +
    " передана администратору. Дождитесь подтверждения времени. " +
    (saved
      ? "Статус доступен в «Моих заявках» в этом браузере."
      : "Сохранение отключено. Статус доступен до закрытия страницы.");
  $("#confirmation").append(text);
  requestForm.reset();
  resetDate();
  $("#result").showModal();
});
async function showStatus() {
  if (!$("#status").open) $("#status").showModal();
  const list = $("#entries");
  list.textContent = "Загрузка…";
  $("#refresh").disabled = true;
  const entries = await Promise.allSettled(
    keys.map((key) => post("/api/v1/requests/status", { key })),
  );
  list.replaceChildren();
  for (const item of entries) {
    if (item.status !== "fulfilled") continue;
    const r = item.value;
    const card = document.createElement("article");
    const title = document.createElement("b"),
      state = document.createElement("span");
    title.textContent = "№ " + r.id + " · " + r.service;
    state.textContent =
      r.order_status === "Отменён"
        ? "Визит отменён"
        : r.status === "Новая"
          ? "Ожидает подтверждения"
          : r.status === "Подтверждена" && r.order_status !== "Запись"
            ? r.order_status
            : r.status;
    const day = (r.assigned_day || r.day).split("-").reverse().join(".");
    card.append(
      title,
      state,
      day + " в " + timeLabel(r.assigned_start || r.start),
    );
    if (r.reply) card.append(document.createElement("br"), r.reply);
    list.append(card);
  }
  if (!list.children.length)
    list.textContent = "Статус пока недоступен. Попробуйте обновить позже.";
  $("#refresh").disabled = false;
}
$("#see").onclick = () => {
  $("#result").close();
  showStatus();
};
$("#refresh").onclick = showStatus;
loadPrices();
