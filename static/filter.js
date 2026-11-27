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

// --- Строка фильтра: плашки ---
const FILTER_DUE = [["overdue", "просрочено"], ["today", "сегодня"], ["week", "неделя"], ["none", "без срока"]];

function renderFilterBar(container, onBoard) {
  const chip = (label, on, toggle, title = "") => {
    const b = el("button", on ? "chip-btn on" : "chip-btn", label);
    if (title) b.title = title;
    b.addEventListener("click", () => { toggle(); saveFilter(); refreshFilter(); });
    return b;
  };
  const group = (label, ...items) => {
    const g = el("div", "filter-group");
    if (label) g.append(el("span", "filter-label", label));
    g.append(...items);
    return g;
  };
  const f = taskFilter;
  const parts = [
    group("", chip("⚑ приоритет", f.priority, () => { f.priority = !f.priority; })),
    group("Сроки", ...FILTER_DUE.map(([value, label]) =>
      chip(label, f.due === value, () => { f.due = f.due === value ? null : value; }))),
    group("Оценка", ...[1, 2, 3, 4, 5].map((p) =>
      chip(String(p), f.points === p, () => { f.points = f.points === p ? null : p; }))),
    group("", chip("×N", f.repeat, () => { f.repeat = !f.repeat; }, "Мультизадачи")),
  ];
  if (!onBoard) parts.push(group("", chip("в канбане", f.board, () => { f.board = !f.board; })));
  if (filterActive()) {
    const reset = el("button", "filter-reset", "сбросить");
    reset.addEventListener("click", () => { taskFilter = { ...FILTER_DEFAULT }; saveFilter(); refreshFilter(); });
    parts.push(reset);
  }
  // Поле текста остаётся тем же элементом (иначе при вводе пропадал бы курсор), остальное — заново
  const text = textInput(container);
  if (container.firstChild !== text) container.prepend(text);
  while (text.nextSibling) text.nextSibling.remove();
  container.append(...parts);
}

// Поле текста: одно на строку фильтра, не пересоздаётся (иначе пропадал бы курсор при вводе)
const filterInputs = new Map();
function textInput(container) {
  if (!filterInputs.has(container)) {
    const wrap = el("div", "filter-text");
    const input = el("input");
    input.placeholder = "Текст — в названии и описании";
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
  if (!match.size) treeEl.append(el("p", "empty filter-empty", "Под фильтр ничего не подходит"));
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
