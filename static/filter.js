// Фильтр задач над списком и канбаном: приоритет, сроки, оценка, мультизадачи, «в канбане».
// Условия складываются (И). В списке остаются подходящие задачи и путь к ним; на доске — подходящие карточки.
// Выбор помнится в браузере
const FILTER_DEFAULT = { text: "", priority: false, due: null, points: null, repeat: false, board: false };
let taskFilter = loadFilter();

function loadFilter() {
  try { return { ...FILTER_DEFAULT, ...JSON.parse(localStorage.getItem("taskFilter")) }; } catch { return { ...FILTER_DEFAULT }; }
}

function saveFilter() {
  try { localStorage.setItem("taskFilter", JSON.stringify(taskFilter)); } catch {}
}

function filterActive() {
  return Object.keys(FILTER_DEFAULT).some((key) => taskFilter[key] !== FILTER_DEFAULT[key]);
}

// Подходит ли задача под все включённые условия
function filterMatches(task) {
  const f = taskFilter;
  // Текст: в названии, «когда сделано» и описании (Markdown), без учёта регистра
  const q = f.text.trim().toLowerCase();
  if (q && !`${task.title} ${task.done_criteria ?? ""} ${task.description ?? ""}`.toLowerCase().includes(q)) return false;
  if (f.priority && !task.priority) return false;
  if (f.repeat && !task.repeat_target) return false;
  if (f.board && !task.board_column_id) return false;
  if (f.points !== null && (task.actual_points ?? task.story_points) !== f.points) return false;
  if (f.due) {
    if (f.due === "none") return !task.due_date;
    if (!task.due_date) return false;
    const { days } = describeDue(task.due_date);
    if (f.due === "overdue" && days >= 0) return false;
    if (f.due === "today" && days !== 0) return false;
    if (f.due === "week" && (days < 0 || days > 7)) return false;
  }
  return true;
}

// --- Строка фильтра: поле текста · «Фильтр ▾» (панель с условиями) · включённые условия плашками с ✕ ---
const FILTER_DUE = [["overdue", t("просрочено")], ["today", t("сегодня")], ["week", t("неделя")], ["none", t("без срока")]];

function changeFilter(update) {
  update(taskFilter);
  saveFilter();
  refreshFilter();
}

// Включённые условия — короткими плашками; ✕ снимает одно
function activeChips(onBoard) {
  const f = taskFilter;
  const items = [];
  if (f.priority) items.push([t("⚑ приоритет"), (x) => { x.priority = false; }]);
  if (f.due) items.push([t("срок: {due}", { due: FILTER_DUE.find(([v]) => v === f.due)[1] }), (x) => { x.due = null; }]);
  if (f.points !== null) items.push([t("оценка {n}", { n: f.points }), (x) => { x.points = null; }]);
  if (f.repeat) items.push(["×N", (x) => { x.repeat = false; }]);
  if (f.board && !onBoard) items.push([t("в канбане"), (x) => { x.board = false; }]);
  return items.map(([label, off]) => {
    const chip = el("button", "filter-chip");
    chip.append(el("span", "", label), el("span", "filter-chip-x", "✕"));
    chip.title = t("Снять");
    chip.addEventListener("click", () => changeFilter(off));
    return chip;
  });
}

// Панель условий: строки «подпись — выбор», как меню задачи
const filterPanel = el("div", "task-menu filter-panel");
filterPanel.hidden = true;
document.body.append(filterPanel);
let filterPanelOnBoard = false;

function renderFilterPanel() {
  const f = taskFilter;
  const rows = [];
  const line = (label, ...content) => {
    const row = el("div", "task-menu-row");
    const box = el("div", "task-menu-due");
    box.append(...content);
    row.append(el("span", "task-menu-label", label), box);
    rows.push(row);
  };
  const chip = (label, on, update) => {
    const b = el("button", on ? "chip-btn on" : "chip-btn", label);
    b.addEventListener("click", () => changeFilter(update));
    return b;
  };
  line(t("Приоритет"), chip(t("⚑ только с приоритетом"), f.priority, (x) => { x.priority = !x.priority; }));
  line(t("Срок"), ...FILTER_DUE.map(([value, label]) => chip(label, f.due === value, (x) => { x.due = x.due === value ? null : value; })));
  line(t("Оценка"), ...[1, 2, 3, 4, 5].map((p) => chip(String(p), f.points === p, (x) => { x.points = x.points === p ? null : p; })));
  const kinds = [chip(t("×N мультизадачи"), f.repeat, (x) => { x.repeat = !x.repeat; })];
  if (!filterPanelOnBoard) kinds.push(chip(t("в канбане"), f.board, (x) => { x.board = !x.board; }));
  line(t("Ещё"), ...kinds);
  if (filterActive()) {
    const reset = el("button", "filter-reset", t("сбросить всё"));
    reset.addEventListener("click", () => { taskFilter = { ...FILTER_DEFAULT }; saveFilter(); refreshFilter(); });
    rows.push(reset);
  }
  filterPanel.replaceChildren(...rows);
}

function openFilterPanel(button, onBoard) {
  filterPanelOnBoard = onBoard;
  renderFilterPanel();
  filterPanel.hidden = false;
  const box = button.getBoundingClientRect();
  const { width } = filterPanel.getBoundingClientRect();
  filterPanel.style.left = `${Math.max(8, Math.min(box.left, innerWidth - width - 8))}px`;
  filterPanel.style.top = `${box.bottom + 6}px`;
}

document.addEventListener("pointerdown", (event) => {
  if (!filterPanel.hidden && !filterPanel.contains(event.target) && !event.target.closest(".filter-btn")) filterPanel.hidden = true;
}, true);
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !filterPanel.hidden) { filterPanel.hidden = true; event.stopImmediatePropagation(); }
}, true);

function renderFilterBar(container, onBoard) {
  const count = activeChips(onBoard).length;
  const button = el("button", count ? "filter-btn on" : "filter-btn", count ? t("Фильтр · {n}", { n: count }) : t("Фильтр"));
  button.append(el("span", "filter-caret", "▾"));
  button.addEventListener("click", () => {
    if (!filterPanel.hidden) { filterPanel.hidden = true; return; }
    openFilterPanel(button, onBoard);
  });
  // Поле текста остаётся тем же элементом (иначе при вводе пропадал бы курсор), остальное — заново
  const text = textInput(container);
  if (container.firstChild !== text) container.prepend(text);
  while (text.nextSibling) text.nextSibling.remove();
  container.append(button, ...activeChips(onBoard));
  if (!filterPanel.hidden && filterPanelOnBoard === onBoard) renderFilterPanel();
}

// Поле текста: одно на строку фильтра, не пересоздаётся (иначе пропадал бы курсор при вводе)
const filterInputs = new Map();
function textInput(container) {
  if (!filterInputs.has(container)) {
    const wrap = el("div", "filter-text");
    const input = el("input");
    input.placeholder = t("Текст — в названии и описании");
    input.addEventListener("input", () => {
      taskFilter.text = input.value;
      saveFilter();
      clearTimeout(input.timer);
      input.timer = setTimeout(refreshFilter, 120);
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && input.value) {
        event.stopPropagation();
        input.value = "";
        input.dispatchEvent(new Event("input"));
      }
    });
    wrap.append(el("span", "filter-icon", "⌕"), input);
    filterInputs.set(container, { wrap, input });
  }
  const { wrap, input } = filterInputs.get(container);
  if (input.value !== taskFilter.text) input.value = taskFilter.text;
  return wrap;
}

// --- Применение ---

// Список: скрыть неподходящее; родители подходящих остаются (приглушённо) как путь,
// подошедшая задача — вместе со всеми подзадачами.
// Свёрнутые ветки при фильтре раскрыты, чтобы найденное было видно
function applyListFilter() {
  const bar = document.getElementById("list-filter");
  if (bar) renderFilterBar(bar, false);
  document.body.classList.toggle("filtering", filterActive());
  const nodes = treeEl.querySelectorAll(".node");
  if (!filterActive()) {
    nodes.forEach((n) => n.classList.remove("filter-hidden", "filter-path"));
    treeEl.querySelector(".filter-empty")?.remove();
    return;
  }
  const keep = new Set();
  const match = new Set();
  // Подошедшая задача показывается со всеми своими подзадачами (inherited)
  const walk = (task, depth, inherited) => {
    const own = inherited || (depth > 0 && filterMatches(task));
    let any = false;
    for (const child of task.children) any = walk(child, depth + 1, own) || any;
    if (own) match.add(task.id);
    if (own || any) keep.add(task.id);
    return own || any;
  };
  currentTrees.forEach((tree) => walk(tree, 0, false));
  nodes.forEach((n) => {
    const id = Number(n.dataset.id);
    n.classList.toggle("filter-hidden", !keep.has(id));
    n.classList.toggle("filter-path", keep.has(id) && !match.has(id));
  });
  treeEl.querySelector(".filter-empty")?.remove();
  if (!match.size) treeEl.append(el("p", "empty filter-empty", t("Под фильтр ничего не подходит")));
}

// Доска: неподходящие карточки прячутся (счётчики колонок не меняются)
function applyBoardFilter() {
  const bar = document.getElementById("board-filter");
  if (bar) renderFilterBar(bar, true);
  if (!boardData) return;
  const cards = new Map(boardData.columns.flatMap((c) => c.tasks).map((t) => [String(t.id), t]));
  boardEl.querySelectorAll(".card").forEach((card) => {
    const task = cards.get(card.dataset.id);
    card.classList.toggle("filter-hidden", filterActive() && task && !filterMatches(task));
  });
}

function refreshFilter() {
  applyListFilter();
  applyBoardFilter();
}

refreshFilter();
