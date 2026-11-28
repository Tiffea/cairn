const historyListEl = document.getElementById("history-list");
const HISTORY_SIZE = 20;
const STABLE_TOP = 3;
let visits = loadVisits();

// История из браузера: id задач, новые первыми
function loadVisits() {
  try { return JSON.parse(localStorage.getItem("history")) || []; } catch { return []; }
}

// Запомнить заход в задачу: поднять наверх, не больше 20. Если задача уже среди трёх последних —
// порядок не трогаем, чтобы список не прыгал при переходах между ними
function recordVisit(taskId) {
  if (visits.slice(0, STABLE_TOP).includes(taskId)) return;
  visits = [taskId, ...visits.filter((id) => id !== taskId)].slice(0, HISTORY_SIZE);
  try { localStorage.setItem("history", JSON.stringify(visits)); } catch {}
  renderHistory();
}

// Большая задача — больше одного уровня вложенности (есть внуки)
function isBig(task) {
  return task.children.some((child) => child.children.length > 0);
}

// Нарисовать историю; удалённые задачи пропускаются
function renderHistory() {
  const items = visits.map((id) => findTask(currentTrees, id)).filter(Boolean).map(({ task, depth }) => {
    const li = el("li", depth === 0 ? "h-milestone" : "");
    li.title = depth === 0 ? `Milestone: ${task.title}` : task.title;
    if (depth === 0) li.append(el("span", "h-stone"));
    li.append(el("span", `h-title${task.status === "done" ? " h-done" : ""}`, task.title));
    if (depth === 0) li.append(el("span", "h-pct", formatPercent(task.percent)));
    if (task.priority) li.append(el("span", "mark priority", "⚑"));
    if (depth !== 0 && isBig(task)) {
      const big = el("span", "mark big", "▦");
      big.title = t("Большая: больше одного уровня вложенности");
      li.append(big);
    }
    // клик — поднять задачу наверх сразу (если она уже открыта в списке, адрес не меняется
    // и переход сам её не поднимет) и перейти к ней
    li.addEventListener("click", () => {
      if (li.dataset.menu) return;
      recordVisit(task.id);
      location.hash = `#/list/${task.id}`;
    });
    // Правый клик (на телефоне — долгое нажатие) — меню задачи; у закрытой там «Открыть снова»
    li.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      openTaskMenu(task.id, event.clientX, event.clientY);
    });
    let pressTimer = null;
    li.addEventListener("pointerdown", (event) => {
      if (event.pointerType !== "touch") return;
      pressTimer = setTimeout(() => { li.dataset.menu = "1"; openTaskMenu(task.id, event.clientX, event.clientY); }, 550);
    });
    ["pointerup", "pointercancel", "pointermove"].forEach((type) => li.addEventListener(type, () => clearTimeout(pressTimer)));
    li.addEventListener("click", (event) => {
      if (li.dataset.menu) { delete li.dataset.menu; event.stopImmediatePropagation(); }
    }, true);
    return li;
  });
  historyListEl.replaceChildren(...items);
  if (!items.length) historyListEl.append(el("li", "empty-line", t("Открытые задачи появятся здесь")));
}

// Ширина панели: тянуть за правый край, 180–480 px, помнится
const resizeHandle = document.querySelector(".resize-handle");
function setSidebarWidth(px) {
  document.documentElement.style.setProperty("--sidebar-width", `${px}px`);
}
try { const saved = Number(localStorage.getItem("sidebarWidth")); if (saved) setSidebarWidth(saved); } catch {}
resizeHandle.addEventListener("pointerdown", (event) => {
  event.preventDefault();
  resizeHandle.setPointerCapture(event.pointerId);
  document.body.classList.add("resizing");
});
resizeHandle.addEventListener("pointermove", (event) => {
  if (!document.body.classList.contains("resizing")) return;
  const width = Math.min(480, Math.max(180, event.clientX));
  setSidebarWidth(width);
  try { localStorage.setItem("sidebarWidth", width); } catch {}
  window.dispatchEvent(new Event("resize"));
});
resizeHandle.addEventListener("pointerup", () => document.body.classList.remove("resizing"));

// Пластинки панели стоят в сохранённом порядке (переставлять больше нельзя)
const headerEl = document.querySelector("header");
const DEFAULT_PLATES = ["brand", "actions", "nav", "history", "footer"];

function plateEls() {
  return [...headerEl.querySelectorAll(":scope > .plate")];
}

function savedPlateOrder() {
  try {
    const order = JSON.parse(localStorage.getItem("plateOrder"));
    return Array.isArray(order) && order.length === DEFAULT_PLATES.length ? order : DEFAULT_PLATES;
  } catch { return DEFAULT_PLATES; }
}

// Расставить пластинки по списку ключей (перед ручкой ширины)
function arrangePlates(order) {
  const byKey = Object.fromEntries(plateEls().map((p) => [p.dataset.plate, p]));
  const handle = headerEl.querySelector(".resize-handle");
  order.forEach((key) => byKey[key] && headerEl.insertBefore(byKey[key], handle));
}

// Расставить пластинки в сохранённом порядке
function applyPlateOrder() {
  arrangePlates(savedPlateOrder());
}

applyPlateOrder();

// История рисуется после каждой загрузки дерева (findTask из graph.js к этому моменту уже есть)
treeListeners.push(renderHistory);
