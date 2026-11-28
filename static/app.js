const treeEl = document.getElementById("tree");
const showDoneEl = document.getElementById("show-done");
const POINTS = [0, 1, 2, 3, 4, 5];
const SCALE = [1, 2, 3, 4, 5];
const collapsed = new Set(loadSet("collapsed"));
const treeListeners = [];
const listCrumbsEl = document.getElementById("list-crumbs");
let listFocusId = null;
const themeListeners = [];
let currentTrees = [];
let pointsById = new Map();

// Запрос к API; ошибка — исключение с текстом и кодом ответа
async function api(path, options = {}) {
  const resp = await fetch(`/api${path}`, {
    headers: { "Content-Type": "application/json" },
    ...options,
    body: options.body && JSON.stringify(options.body),
  });
  const data = await resp.json().catch(() => null);
  if (!resp.ok) {
    const err = new Error(data?.error || `HTTP ${resp.status}`);
    err.status = resp.status;
    err.data = data;
    throw err;
  }
  return data;
}

// Набор id из браузера (свёрнутые ветки и т. п.)
function loadSet(key) {
  try { return JSON.parse(localStorage.getItem(key)) || []; } catch { return []; }
}

// Сохранить набор id в браузере
function saveSet(key, set) {
  try { localStorage.setItem(key, JSON.stringify([...set])); } catch {}
}

// Класс уровня по глубине (для начертания названия)
function levelClass(depth) {
  return depth <= 2 ? `level-${depth}` : "level-deep";
}

// Значение CSS-переменной текущей темы
function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

// Самый большой вес в milestone, не считая сам корень
function maxWeight(tree) {
  return Math.max(0, ...tree.children.map((c) => Math.max(c.weight, maxWeight(c))));
}

// Вид узла: законченные — тёмно-зелёные, приоритетные — цвет приоритета, milestone — светло-серый, задачи — серые; k — доля веса для размера
function nodeLook(task, depth, maxW) {
  const done = task.status === "done";
  // Цвет: закрыта — зелёный, приоритет — оранжевый, сейчас на канбане — синий, иначе серый
  const color = done ? "--done" : task.priority ? "--priority" : task.board_column_id ? "--deep-blue"
    : depth === 0 ? "--stone" : "--node";
  const k = depth === 0 ? 1 : maxW ? Math.sqrt(task.weight) / Math.sqrt(maxW) : 0;
  return { color: cssVar(color), k, root: depth === 0 };
}

// Процент для показа: целое число или «—» при нулевом весе
function formatPercent(percent) {
  return percent === null ? "—" : `${Math.round(percent)}%`;
}

// Ряд кнопок-сегментов для выбора значения (оценка): клик, ←→, цифры с клавиатуры, ⌫ — пусто
function createSegmented(container, values, onChange) {
  let current = null;
  let typed = "";
  let typedTimer = null;
  container.classList.add("segmented");
  const buttons = values.map(({ value, label }) => {
    const button = el("button", "", label);
    button.type = "button";
    button.addEventListener("click", () => select(value, true));
    container.append(button);
    return button;
  });
  const indexOf = (value) => values.findIndex((v) => v.value === value);

  // Выбрать значение: подсветка, фокус по Tab попадает на выбранную кнопку
  function select(value, fire) {
    current = value;
    buttons.forEach((b, i) => {
      b.classList.toggle("on", values[i].value === value);
      b.tabIndex = values[i].value === value || (indexOf(value) < 0 && i === 0) ? 0 : -1;
    });
    if (fire && onChange) onChange(value);
  }

  // Выбрать с клавиатуры и оставить фокус на выбранной кнопке
  function pick(value) {
    select(value, true);
    buttons[indexOf(value)]?.focus();
  }

  container.addEventListener("keydown", (event) => {
    if (container.classList.contains("disabled")) return;
    const i = indexOf(current);
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault();
      const next = Math.min(values.length - 1, Math.max(0, i + (event.key === "ArrowRight" ? 1 : -1)));
      pick(values[next].value);
    } else if (/^[0-9]$/.test(event.key)) {
      event.preventDefault();
      typed = (typed + event.key).slice(-2);
      clearTimeout(typedTimer);
      typedTimer = setTimeout(() => { typed = ""; }, 700);
      const match = values.find((v) => String(v.value) === typed) ?? values.find((v) => String(v.value) === event.key);
      if (match) pick(match.value);
    } else if ((event.key === "Backspace" || event.key === "Delete") && indexOf(null) >= 0) {
      event.preventDefault();
      pick(null);
    }
  });

  return {
    element: container,
    get: () => current,
    set: (value) => select(value, false),
    focus: () => (buttons[indexOf(current)] ?? buttons[0]).focus(),
    setDisabled(disabled) {
      container.classList.toggle("disabled", disabled);
      buttons.forEach((b) => { b.disabled = disabled; });
    },
  };
}

// Дата ГГГГ-ММ-ДД в местном времени (без сдвига часового пояса)
function isoDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// Срок словами: «сегодня», «завтра», «вчера» или «5 дек»; и сколько дней осталось (отрицательно — просрочено)
function describeDue(iso) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const [y, m, d] = iso.split("-").map(Number);
  const due = new Date(y, m - 1, d);
  const days = Math.round((due - today) / 86400000);
  const words = { 0: t("сегодня"), 1: t("завтра"), [-1]: t("вчера") };
  const months = LANG === "en"
    ? ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    : ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
  // До двух недель — сколько осталось («ещё 3 дня»), дальше — дата
  const left = days >= 2 && days <= 14 ? t("ещё {n}", { n: `${days} ${plural(days, "день", "дня", "дней")}` }) : null;
  const text = words[days] ?? left ?? `${d} ${months[m - 1]}${y !== today.getFullYear() ? ` ${y}` : ""}`;
  return { text, days };
}

// Метка срока у задачи: просрочено — красная, сегодня/завтра — цвета приоритета, до 14 дней — синяя, дальше — приглушённая
function renderDue(task) {
  const { text, days } = describeDue(task.due_date);
  const tone = task.status === "done" ? "" : days < 0 ? " overdue" : days <= 1 ? " soon" : days <= 14 ? " left" : "";
  const badge = el("span", `due-badge${tone}`, text);
  badge.title = t("Срок: {date}", { date: task.due_date });
  return badge;
}

// Число задач в ветке, включая саму задачу
function countNodes(task) {
  return 1 + task.children.reduce((sum, child) => sum + countNodes(child), 0);
}

// Создать элемент с классом и текстом
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// Стрелка: свернуть/развернуть ветку; у листа — пустое место
function renderArrow(task, node) {
  if (!task.children.length) return el("span");
  const arrow = el("button", "arrow", "▼");
  arrow.addEventListener("click", () => {
    node.classList.toggle("collapsed");
    if (node.classList.contains("collapsed")) collapsed.add(task.id);
    else collapsed.delete(task.id);
    saveSet("collapsed", collapsed);
  });
  return arrow;
}

// Кружок-чекбокс: закрыть или снова открыть задачу
function renderCheck(task) {
  const check = el("button", "check");
  check.title = task.status === "done" ? t("Открыть снова") : t("Закрыть");
  check.addEventListener("click", async () => {
    if (task.status === "done") return toggleDone(task);
    // Закрытие: пока список перерисовывается, задача держится видимой, потом растворяется
    fadingTaskId = task.id;
    await toggleDone(task);
    if (findTask(currentTrees, task.id)?.task.status === "done") fadeOutTask(task.id, false);
    else fadingTaskId = null;
  });
  return check;
}

// Переименование в списке: название становится полем; Enter или уход с поля — сохранить, Esc — отменить
function startRename(task, title) {
  window.getSelection()?.removeAllRanges();
  const input = el("input", "rename-input");
  input.value = task.title;
  input.dataset.hash = "";
  input.hashExclude = () => subtreeIds(task);
  title.replaceWith(input);
  input.focus();
  input.select();
  let finished = false;
  const finish = (save) => {
    if (finished) return;
    finished = true;
    const value = input.value.trim();
    if (!save || !value || value === task.title) { input.replaceWith(title); return; }
    title.textContent = smartRename(task, value).title;
    input.replaceWith(title);
    act(() => applySmartRename(task, value));
  };
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") { event.preventDefault(); finish(true); }
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); finish(false); }
  });
  input.addEventListener("blur", () => finish(true));
}

// Задача, у которой строка действий закреплена открытой (после клика по ней); снимается, когда мышь уходит
let pinnedActionsId = null;
document.addEventListener("pointermove", (event) => {
  if (pinnedActionsId === null) return;
  const row = event.target.closest?.(".row");
  if (row && row.closest(".node")?.dataset.id === String(pinnedActionsId)) return;
  pinnedActionsId = null;
  document.querySelectorAll(".row.actions-pinned").forEach((r) => r.classList.remove("actions-pinned"));
});

// Меню задачи по правому клику: оценка (у листьев), приоритет, срок. Изменения сохраняются сразу,
// меню остаётся открытым и обновляется; Esc, клик мимо или прокрутка — закрыть
const taskMenu = el("div", "task-menu");
taskMenu.hidden = true;
document.body.append(taskMenu);
let taskMenuId = null;
let taskMenuActions = [];

function closeTaskMenu() {
  taskMenu.hidden = true;
  taskMenuId = null;
}

async function patchFromMenu(fields) {
  const id = taskMenuId;
  await act(() => api(`/tasks/${id}`, { method: "PATCH", body: fields }));
  if (taskMenuId === id) renderTaskMenu();
}

function renderTaskMenu() {
  const found = findTask(currentTrees, taskMenuId);
  if (!found) return closeTaskMenu();
  const task = found.task;
  const rows = [el("div", "task-menu-title", task.title)];
  // Действия места, откуда открыли меню (на графе — «Показать отдельно»)
  if (taskMenuActions.length) {
    const box = el("div", "task-menu-actions");
    for (const action of taskMenuActions) {
      const b = el("button", "chip-btn", action.label);
      b.addEventListener("click", () => { closeTaskMenu(); action.run(); });
      box.append(b);
    }
    rows.push(box);
  }
  // Закрытая задача — сразу «вернуть»
  if (task.status === "done") {
    const back = el("button", "chip-btn", t("↩ Открыть снова"));
    back.addEventListener("click", async () => {
      await act(() => api(`/tasks/${task.id}/reopen`, { method: "POST" }));
      if (taskMenuId === task.id) renderTaskMenu();
    });
    const box = el("div", "task-menu-actions");
    box.append(back);
    rows.push(box);
  }
  const line = (label, ...content) => {
    const row = el("div", "task-menu-row");
    row.append(el("span", "task-menu-label", label), ...content);
    rows.push(row);
  };

  if (!task.children.length) {
    const picker = createSegmented(el("span"), SCALE.map((p) => ({ value: p, label: String(p) })),
      (value) => patchFromMenu({ story_points: value }));
    picker.set(task.story_points);
    line(t("Оценка"), picker.element);
  }

  const prio = el("input", "switch");
  prio.type = "checkbox";
  prio.checked = Boolean(task.priority);
  prio.addEventListener("change", () => patchFromMenu({ priority: prio.checked }));
  line(t("Приоритет"), prio);

  // Срок: одна плашка; варианты открываются в окне
  const dueBox = el("div", "task-menu-due");
  // плашка как у «+ в темы»: без срока — «выбрать», со сроком — сам срок («ещё 3 дня»), клик — изменить
  const dueBtn = el("button", "chip-btn", task.due_date ? describeDue(task.due_date).text : t("выбрать"));
  if (task.due_date) dueBtn.title = t("Изменить срок");
  dueBtn.addEventListener("click", async () => {
    const value = await pickDue({ title: task.due_date ? t("Изменить срок") : t("Задать срок"), text: task.title,
                                  current: task.due_date });
    if (value !== null) patchFromMenu({ due_date: value || null });
  });
  dueBox.append(dueBtn);
  line(t("Срок"), dueBox);

  // Канбан: колонки доски milestone (текущая подсвечена) и «убрать»; колонки грузятся с сервера
  if (found.depth > 0) {
    const boardBox = el("div", "task-menu-due");
    boardBox.append(el("span", "task-menu-label", "…"));
    line(t("Канбан"), boardBox);
    fillBoardRow(task, boardBox);
  }
  taskMenu.replaceChildren(...rows);
}

// Строка «Канбан» в меню задачи: кнопки колонок; тему (задачу с подзадачами) нельзя, если есть внуки
async function fillBoardRow(task, box) {
  if (task.children.some((child) => child.children.length)) {
    box.replaceChildren(el("span", "task-menu-label", t("нельзя: у подзадач есть свои подзадачи")));
    return;
  }
  const milestoneId = findPath(currentTrees, task.id)[0].id;
  let board;
  try { board = await api(`/milestones/${milestoneId}/board`); } catch { return; }
  if (taskMenuId !== task.id) return;
  // Уже на доске — где стоит и «убрать»; нет — одна кнопка «в темы»
  if (task.board_column_id) {
    const column = board.columns.find((c) => c.id === task.board_column_id);
    const off = el("button", "btn", t("Вернуть"));
    off.title = t("Убрать с доски обратно в список (задача и подзадачи останутся как есть)");
    off.addEventListener("click", async () => {
      await act(() => api(`/tasks/${task.id}/board`, { method: "DELETE" }));
      if (taskMenuId === task.id) renderTaskMenu();
    });
    box.replaceChildren(el("span", "", t("в «{title}»", { title: column?.title ?? "?" })), off);
    return;
  }
  const topic = board.columns.find((c) => c.role === "topic");
  if (!topic) {
    box.replaceChildren(el("span", "task-menu-label", t("на доске нет колонки тем")));
    return;
  }
  const add = el("button", "chip-btn", t("+ в темы"));
  add.title = task.children.length ? t("Задача встанет в «Тему», её подзадачи — в колонку подзадач") : "";
  add.addEventListener("click", async () => {
    if (await takeToBoard(task, topic.id) && taskMenuId === task.id) renderTaskMenu();
  });
  box.replaceChildren(add);
}

// Взять задачу на доску в колонку: без срока — спросить срок; ошибку (лимит и т. п.) показать.
// Возвращает true, если получилось
async function takeToBoard(task, columnId) {
  try {
    // срок спрашиваем только у самостоятельной задачи; у подзадачи темы на доске — не нужен
    const parent = findPath(currentTrees, task.id)?.at(-2);
    if (!task.due_date && !parent?.board_column_id) {
      const due = await askDue(task.title);
      if (!due) return false;
      await api(`/tasks/${task.id}`, { method: "PATCH", body: { due_date: due } });
    }
    await api(`/tasks/${task.id}/board`, { method: "POST", body: { column_id: columnId } });
    return true;
  } catch (err) {
    notify(err.message);
    return false;
  } finally {
    await loadTree();
  }
}

function openTaskMenu(taskId, x, y, actions = []) {
  taskMenuId = taskId;
  taskMenuActions = actions;
  renderTaskMenu();
  taskMenu.hidden = false;
  // Прижать к курсору, не вылезая за край окна
  const { width, height } = taskMenu.getBoundingClientRect();
  taskMenu.style.left = `${Math.max(8, Math.min(x, innerWidth - width - 8))}px`;
  taskMenu.style.top = `${Math.max(8, Math.min(y, innerHeight - height - 8))}px`;
}

document.addEventListener("pointerdown", (event) => {
  // клик по окну поверх меню («Нужен срок», подтверждение) меню не закрывает
  if (!taskMenu.hidden && !taskMenu.contains(event.target) && !event.target.closest(".dialog-backdrop")) closeTaskMenu();
}, true);
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !taskMenu.hidden) {
    closeTaskMenu();
    event.stopImmediatePropagation();
  }
}, true);
window.addEventListener("resize", closeTaskMenu);
document.addEventListener("scroll", closeTaskMenu, true);

// Кнопка «✕»: удалить задачу (с подтверждением), видна при наведении на строку
function renderDelete(task) {
  const button = el("button", "row-delete", t("✕ удалить"));
  button.title = t("Удалить");
  button.addEventListener("click", () => deleteTask(task));
  return button;
}

// Счётчик мультизадачи «3/5 +1»: клик — засчитать повтор, правый клик или долгое нажатие — отменить
function renderRepeat(task, repeats) {
  const button = el("button", "repeat-pill", `${repeats.done}/${repeats.total}`);
  if (task.status !== "done") button.append(el("span", "repeat-plus", "+1"));
  button.title = t("Клик — +1 повтор; правый клик или долгое нажатие — −1");
  const send = (delta) => act(() => api(`/tasks/${task.id}/repeat`, { method: "POST", body: { delta } }));
  let holdTimer = null;
  let held = false;
  button.addEventListener("pointerdown", () => {
    held = false;
    holdTimer = setTimeout(() => { held = true; send(-1); }, 550);
  });
  button.addEventListener("pointerup", () => clearTimeout(holdTimer));
  button.addEventListener("pointerleave", () => clearTimeout(holdTimer));
  button.addEventListener("click", () => {
    if (held || task.status === "done") return;
    send(1);
  });
  button.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    clearTimeout(holdTimer);
    send(-1);
  });
  return button;
}

// Значок копилки у milestone: баланс; клик — панель наград
function renderPointsBadge(task) {
  const badge = el("button", "points-badge", `◆ ${pointsById.get(task.id) ?? 0}`);
  badge.title = t("Копилка и награды");
  badge.addEventListener("click", () => openWallet(task));
  return badge;
}

// Кнопка у главной задачи: свернуть всех детей (видны только они, без их подзадач) или развернуть обратно
function renderGrandToggle(task, node) {
  const parents = task.children.filter((c) => c.children.length);
  const button = el("button", "points-badge grand-toggle");
  const update = () => {
    const hidden = parents.every((c) => collapsed.has(c.id));
    button.textContent = hidden ? t("▸ показать подзадачи") : t("▾ скрыть подзадачи");
    button.title = hidden ? t("Развернуть детей") : t("Оставить только детей, их подзадачи свернуть");
    return hidden;
  };
  update();
  button.addEventListener("click", () => {
    const hide = !parents.every((c) => collapsed.has(c.id));
    for (const child of parents) {
      if (hide) collapsed.add(child.id); else collapsed.delete(child.id);
      node.querySelector(`:scope > .children > .node[data-id="${child.id}"]`)?.classList.toggle("collapsed", hide);
    }
    saveSet("collapsed", collapsed);
    update();
  });
  return button;
}

// Чек-лист в описании (Markdown «- [ ]» / «- [x]»): сколько отмечено из скольких; пустые пункты не считаются;
// меньше двух пунктов — null
function countChecklist(description) {
  const items = (description || "").match(/^\s*[-*+]\s+\[[ xX]\][ \t]*\S/gm) || [];
  if (items.length < 2) return null;
  return { done: items.filter((item) => /\[[xX]\]/.test(item)).length, total: items.length };
}

// Узел дерева: строка и дети рекурсивно; maxW — самый большой вес в milestone
function renderNode(task, depth, maxW = maxWeight(task)) {
  const node = el("div", `node ${levelClass(depth)}`);
  const look = nodeLook(task, depth, maxW);
  node.style.setProperty("--color", look.color);
  node.dataset.id = task.id;
  if (task.status === "done") node.classList.add("done");
  if (task.id === fadingTaskId) node.classList.add("fading");
  if (collapsed.has(task.id)) node.classList.add("collapsed");

  const row = el("div", "row");
  const bar = el("div", "bar");
  const fill = el("div", "fill");
  fill.style.width = `${task.percent ?? 0}%`;
  bar.append(fill);
  // Шкала только у узлов с двумя и более детьми; у остальных место остаётся пустым,
  // а если в описании 2+ чекбокса — там шкала чек-листа («3/5»), на процент задачи она не влияет
  const repeats = task.repeat_target && !task.children.length
    ? { done: Math.min(task.repeat_done, task.repeat_target), total: task.repeat_target } : null;
  const checklist = repeats ?? (task.children.length < 2 ? countChecklist(task.description) : null);
  if (checklist) {
    bar.classList.add("bar-checklist");
    fill.style.width = `${(checklist.done / checklist.total) * 100}%`;
    bar.title = repeats ? t("Повторы мультизадачи") : t("Чек-лист в описании задачи");
  } else if (task.children.length < 2) {
    bar.classList.add("bar-off");
  }
  const title = el("span", "title", task.title);
  title.addEventListener("click", () => {
    // после долгого нажатия (открылось меню) редактор не открываем
    if (title.dataset.menuOpened) { delete title.dataset.menuOpened; return; }
    openEditor(task);
  });
  const titleCell = el("span", "title-cell");
  titleCell.append(title);
  if (depth === 0) titleCell.append(renderPointsBadge(task));
  if (depth === 0 && task.children.some((c) => c.children.length)) titleCell.append(renderGrandToggle(task, node));
  if (repeats) titleCell.append(renderRepeat(task, repeats));
  if (task.due_date) titleCell.append(renderDue(task));
  // Двойной клик по пустому месту после названия — переименовать прямо в списке
  titleCell.addEventListener("dblclick", (event) => {
    if (event.target === titleCell) startRename(task, title);
  });
  // На телефоне — долгое нажатие на то же место (палец не сдвинулся больше чем на 10 px)
  let pressTimer = null;
  let pressStart = null;
  const cancelPress = () => { clearTimeout(pressTimer); pressTimer = null; };
  titleCell.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "touch" || event.target !== titleCell) return;
    pressStart = { x: event.clientX, y: event.clientY };
    pressTimer = setTimeout(() => { pressTimer = null; startRename(task, title); }, 550);
  });
  titleCell.addEventListener("pointermove", (event) => {
    if (pressTimer && Math.hypot(event.clientX - pressStart.x, event.clientY - pressStart.y) > 10) cancelPress();
  });
  titleCell.addEventListener("pointerup", cancelPress);
  titleCell.addEventListener("pointercancel", cancelPress);
  // У листа процент всегда 0 или 100 — его заменяет кружок; место остаётся пустым
  const percent = el("span", "percent",
    checklist ? `${Math.round((checklist.done / checklist.total) * 100)}%` : formatPercent(task.percent));
  if (checklist) percent.classList.add("pct-checklist");
  else if (task.children.length === 0) percent.classList.add("pct-off");
  // Действия — отдельной строкой под названием: подзадача и удалить.
  // После клика по ним строка остаётся раскрытой и после перерисовки списка, пока мышь не уйдёт с задачи
  const actions = el("div", "row-actions");
  actions.addEventListener("pointerdown", () => { pinnedActionsId = task.id; });
  if (task.id === pinnedActionsId) row.classList.add("actions-pinned");
  actions.append(renderAddSub(task), renderDelete(task));
  row.append(renderArrow(task, node), renderCheck(task), titleCell, bar, percent, actions);
  // Правый клик (на телефоне — долгое нажатие на название) — меню: оценка, приоритет, срок
  row.addEventListener("contextmenu", (event) => {
    if (event.target.closest(".repeat-pill, input")) return;
    event.preventDefault();
    openTaskMenu(task.id, event.clientX, event.clientY, listTaskActions(task));
  });
  let menuTimer = null;
  title.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "touch") return;
    menuTimer = setTimeout(() => {
      menuTimer = null;
      title.dataset.menuOpened = "1";
      openTaskMenu(task.id, event.clientX, event.clientY, listTaskActions(task));
    }, 550);
  });
  const cancelMenuPress = () => clearTimeout(menuTimer);
  title.addEventListener("pointerup", cancelMenuPress);
  title.addEventListener("pointercancel", cancelMenuPress);
  title.addEventListener("pointermove", cancelMenuPress);
  node.append(row);

  const children = el("div", "children");
  for (const child of task.children) children.append(renderNode(child, depth + 1, maxW));
  node.append(children);
  return node;
}

// Загрузить все milestones с деревьями, нарисовать список и оповестить другие виды
async function loadTree() {
  const milestones = await api("/milestones");
  const trees = await Promise.all(milestones.map((p) => api(`/tasks/${p.id}/tree`)));
  pointsById = new Map(milestones.map((m) => [m.id, m.points]));
  currentTrees = trees;
  renderAll();
}

// Нарисовать список и оповестить другие виды по уже загруженным деревьям
function renderAll() {
  renderList();
  for (const listener of treeListeners) listener(currentTrees);
}

// Список и поле новой подзадачи (если было открыто — возвращается на место после перерисовки)
function renderList() {
  drawList();
  placeAddRows();
  if (typeof applyListFilter === "function") applyListFilter();
}

// Пункты меню задачи в списке: отдельно на графе (задача с подзадачами) и отдельно в списке
function listTaskActions(task) {
  const actions = [{ label: t("⤢ Показать отдельно на графе"), run: () => { location.hash = `#/graph/${task.id}`; } }];
  if (listFocusId !== task.id) actions.push({ label: t("☰ Показать отдельно в списке"), run: () => { location.hash = `#/list/${task.id}`; } });
  return actions;
}

// Список: все milestones или только выбранная задача с её детьми (listFocusId) и путём сверху
function drawList() {
  listCrumbsEl.replaceChildren();
  if (listFocusId === null) {
    treeEl.replaceChildren(...currentTrees.map((tree) => renderNode(tree, 0)));
    if (!currentTrees.length) treeEl.append(el("p", "empty", t("Пока нет milestones")));
    return;
  }
  const found = findTask(currentTrees, listFocusId);
  if (!found) {
    treeEl.replaceChildren(el("p", "empty", currentTrees.length ? t("Задача не найдена") : ""));
    return;
  }
  listCrumbsEl.replaceChildren(...crumbs(currentTrees, listFocusId, t("Все"), "#/list", (id) => `#/list/${id}`));
  // правый клик по названию задачи в пути — то же меню, что у строки
  listCrumbsEl.querySelector(".current")?.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    openTaskMenu(found.task.id, event.clientX, event.clientY, listTaskActions(found.task));
  });
  treeEl.replaceChildren(renderNode(found.task, found.depth, found.maxW));
}

// Применить тему: атрибут на <html>, иконка кнопки, перерисовка цветов
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  // цвет системной полосы телефона — под фон темы
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", getComputedStyle(document.body).backgroundColor);
  const themeButton = document.getElementById("theme-toggle");
  themeButton.textContent = theme === "light" ? "☾" : "☀";
  themeButton.setAttribute("aria-label", theme === "light" ? t("Ночь") : t("День"));
  themeButton.title = theme === "light" ? t("Включить ночь (T)") : t("Включить день (T)");
  for (const listener of themeListeners) listener(theme);
  renderAll();
}

// Темы: Сова (по умолчанию) и Север (Nord); режим (тёмный/светлый) — отдельно, у каждой темы оба
const PALETTES = [
  { id: "owl", name: t("Сова"), swatch: ["#011627", "#7fdbca"] },
  { id: "nord", name: t("Север"), swatch: ["#2e3440", "#88c0d0"] },
];

function applyPalette(id) {
  if (id === "owl") delete document.documentElement.dataset.palette;
  else document.documentElement.dataset.palette = id;
  try { localStorage.setItem("palette", id); } catch {}
  applyTheme(document.documentElement.dataset.theme || "dark");
}

// Настройки → Вид: плашки тем с образцом цвета и переключатель режима
function renderAppearance() {
  const current = document.documentElement.dataset.palette || "owl";
  document.getElementById("palette-picker").replaceChildren(...PALETTES.map((p) => {
    const b = el("button", p.id === current ? "palette-btn on" : "palette-btn");
    const swatch = el("span", "palette-swatch");
    swatch.style.background = `linear-gradient(135deg, ${p.swatch[0]} 55%, ${p.swatch[1]} 55%)`;
    b.append(swatch, el("span", "", p.name));
    b.addEventListener("click", () => { applyPalette(p.id); renderAppearance(); });
    return b;
  }));
  const mode = createSegmented(el("span"), [{ value: "dark", label: t("Тёмный") }, { value: "light", label: t("Светлый") }],
    (value) => { try { localStorage.setItem("theme", value); } catch {} applyTheme(value); });
  mode.set(document.documentElement.dataset.theme || "dark");
  document.getElementById("mode-picker").replaceChildren(mode.element);
}
themeListeners.push(() => { if (document.getElementById("palette-picker")) renderAppearance(); });

// Язык интерфейса: русский или английский; выбор помнится, страница перезагружается с новым языком
const langPicker = createSegmented(document.getElementById("lang-picker"),
  [{ value: "ru", label: "Русский" }, { value: "en", label: "English" }], (value) => {
    if (value === LANG) return;
    try { localStorage.setItem("lang", value); } catch {}
    location.reload();
  });
langPicker.set(LANG);

// Размер текста: масштаб интерфейса (кроме графа — у него свой зум); помнится в браузере
const ZOOMS = [{ value: 0.9, label: t("Мельче") }, { value: 1, label: t("Обычный") },
               { value: 1.15, label: t("Крупнее") }, { value: 1.3, label: t("Ещё крупнее") }];
function applyZoom(value) {
  document.documentElement.style.setProperty("--ui-zoom", value);
  try { localStorage.setItem("uiZoom", value); } catch {}
}
const zoomPicker = createSegmented(document.getElementById("zoom-picker"), ZOOMS, applyZoom);
zoomPicker.set(Number(getComputedStyle(document.documentElement).getPropertyValue("--ui-zoom")) || 1);

// Раскладка: панель закреплена слева (sidebar) или скрыта — компактный режим (compact).
// На телефоне — всегда компактный, панель выдвигается поверх страницы. Выбор помнится; граф пересчитывает размер холста.
const phoneQuery = matchMedia("(max-width: 700px)");
function savedLayout() {
  try { return localStorage.getItem("layout") === "compact" ? "compact" : "sidebar"; } catch { return "sidebar"; }
}
function applyLayout(mode = savedLayout()) {
  const compact = phoneQuery.matches || mode === "compact";
  document.body.classList.toggle("sidebar", !compact);
  document.body.classList.toggle("compact", compact);
  document.body.classList.remove("drawer-open");
  placeQuickAdd(compact);
  window.dispatchEvent(new Event("resize"));
}

// Строка «Новая задача» одна: в панели — под поиском, в компактном режиме — по центру сверху перед лупой
function placeQuickAdd(compact) {
  const quick = document.querySelector(".quick-wrap");
  if (compact) document.querySelector(".compact-center").prepend(quick);
  else document.getElementById("search-open").after(quick);
}

// Запомнить и применить раскладку
function setLayout(mode) {
  try { localStorage.setItem("layout", mode); } catch {}
  applyLayout(mode);
}

// Выдвижная панель в компактном режиме: открыть, закрыть
function setDrawer(open) {
  document.body.classList.toggle("drawer-open", open && document.body.classList.contains("compact"));
}
// ☰ — одна кнопка «показать/скрыть панель»: на компьютере переключает закреплённую панель и компактный режим,
// на телефоне выдвигает панель поверх страницы и убирает её
document.getElementById("drawer-open").addEventListener("click", () => {
  if (phoneQuery.matches) setDrawer(true); else setLayout("sidebar");
});
document.getElementById("drawer-close").addEventListener("click", () => {
  if (phoneQuery.matches) setDrawer(false); else setLayout("compact");
});
document.querySelector(".drawer-backdrop").addEventListener("click", () => setDrawer(false));
document.getElementById("ghost-search").addEventListener("click", () => openSearch());
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && document.body.classList.contains("drawer-open")) setDrawer(false);
});
// Переход по пункту меню или истории в компактном режиме закрывает панель
window.addEventListener("hashchange", () => setDrawer(false));
phoneQuery.addEventListener("change", () => applyLayout());
applyLayout();

// Кнопка темы: переключить и запомнить
document.getElementById("theme-toggle").addEventListener("click", () => {
  const theme = document.documentElement.dataset.theme === "light" ? "dark" : "light";
  try { localStorage.setItem("theme", theme); } catch {}
  applyTheme(theme);
});

// Переключить вид по адресу (#/list, #/list/<id>, #/graph, #/graph/<id>, #/board, #/board/<id>);
// «назад» браузера работает сам
function route() {
  const graph = location.hash.match(/^#\/graph(?:\/(\d+))?$/);
  const board = location.hash.match(/^#\/board(?:\/(\d+))?$/);
  const list = location.hash.match(/^#\/list\/(\d+)$/);
  const materials = location.hash.match(/^#\/materials(?:\/(\d+))?$/);
  const view = graph ? "graph" : board ? "board" : materials ? "materials" : location.hash === "#/settings" ? "settings"
    : location.hash === "#/activity" ? "activity" : "list";
  const focus = list ? Number(list[1]) : null;
  if (view === "list" && focus !== listFocusId) {
    listFocusId = focus;
    renderList();
  }
  document.body.dataset.view = view;
  for (const tab of document.querySelectorAll(".tab")) {
    tab.classList.toggle("active", tab.dataset.view === view);
  }
  const section = document.getElementById(`view-${view}`);
  section.classList.remove("view-enter");
  void section.offsetWidth;
  section.classList.add("view-enter");
  closeGraphMenu();
  if (view === "graph") showGraph(graph[1] ? Number(graph[1]) : null);
  if (view === "board") showBoard(board[1] ? Number(board[1]) : null);
  if (view === "materials") showMaterials(materials[1] ? Number(materials[1]) : null);
  if (view === "activity") showActivity();
  if (focus !== null) recordVisit(focus);
}

// Выполнить действие и перерисовать; ошибку показать
async function act(action) {
  try {
    await action();
  } catch (err) {
    notify(err.message);
  }
  await loadTree();
}

// Закрыть/открыть; если внутри открытые — спросить про принудительное закрытие
function toggleDone(task) {
  return act(async () => {
    if (task.status === "done") return api(`/tasks/${task.id}/reopen`, { method: "POST" });
    try {
      await api(`/tasks/${task.id}/close`, { method: "POST" });
    } catch (err) {
      if (err.status !== 409) throw err;
      const n = err.data.open_descendants;
      const all = await confirmDialog({ title: t("Закрыть «{title}» целиком?", { title: task.title }),
                                        text: t("Внутри открытых задач: {n}. Закроются все.", { n }), ok: t("Закрыть всё") });
      if (!all) return;
      await api(`/tasks/${task.id}/close`, { method: "POST", body: { force: true } });
    }
    showUndo(t("«{title}» закрыта", { title: task.title }), () => api(`/tasks/${task.id}/reopen`, { method: "POST" }));
  });
}

// Окно «Выполненные»: все закрытые задачи, свежие сверху, с поиском; «Вернуть» открывает задачу снова
function openDoneList() {
  const backdrop = el("div", "dialog-backdrop");
  const box = el("div", "dialog done-dialog");
  const input = el("input", "take-input");
  input.placeholder = t("Найти среди выполненных");
  const list = el("ul", "parent-list done-list");
  const close = () => { window.removeEventListener("keydown", onKey, true); backdrop.remove(); };
  const ago = (doneAt) => {
    if (!doneAt) return "";
    const days = Math.floor((Date.now() - new Date(`${doneAt.replace(" ", "T")}Z`)) / 86400000);
    return days <= 0 ? t("сегодня") : days === 1 ? t("вчера") : t("{n} назад", { n: `${days} ${plural(days, "день", "дня", "дней")}` });
  };
  const render = () => {
    const q = input.value.trim().toLowerCase();
    const done = [];
    const walk = (task, path) => {
      if (task.status === "done" && path.length) done.push({ task, path: path.slice(1).join(" › ") || path[0] });
      task.children.forEach((child) => walk(child, [...path, task.title]));
    };
    currentTrees.forEach((tree) => walk(tree, []));
    const items = done.filter(({ task, path }) => `${task.title} ${path}`.toLowerCase().includes(q))
      .sort((a, b) => (b.task.done_at ?? "").localeCompare(a.task.done_at ?? "")).slice(0, 100);
    list.replaceChildren(...items.map(({ task, path }) => {
      const li = el("li", "done-item");
      const text = el("div", "done-text");
      text.append(el("span", "", task.title), el("span", "path", [path, ago(task.done_at)].filter(Boolean).join(" · ")));
      const back = el("button", "btn", t("Вернуть"));
      back.addEventListener("click", async () => {
        await act(() => api(`/tasks/${task.id}/reopen`, { method: "POST" }));
        render();
      });
      li.append(text, back);
      return li;
    }));
    if (!items.length) list.append(el("li", "path", q ? t("Ничего не найдено") : t("Выполненных задач пока нет")));
  };
  const onKey = (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    close();
  };
  box.append(el("div", "dialog-title", t("Выполненные")), input, list);
  backdrop.append(box);
  document.body.append(backdrop);
  window.addEventListener("keydown", onKey, true);
  backdrop.addEventListener("mousedown", (event) => { if (event.target === backdrop) close(); });
  input.addEventListener("input", render);
  render();
  input.focus();
}
document.getElementById("done-open").addEventListener("click", openDoneList);

// Плашка внизу «… закрыта · Вернуть» на 6 с: «Вернуть» открывает задачу снова
const undoEl = el("div", "undo-toast");
undoEl.hidden = true;
document.body.append(undoEl);
let undoTimer = null;

function showUndo(text, undo) {
  clearTimeout(undoTimer);
  const button = el("button", "", t("Вернуть"));
  button.addEventListener("click", async () => {
    undoEl.hidden = true;
    clearTimeout(undoTimer);
    await act(undo);
  });
  undoEl.replaceChildren(el("span", "", text), button);
  undoEl.hidden = false;
  undoTimer = setTimeout(() => { undoEl.hidden = true; }, 6000);
}

// Плавный уход только что закрытой задачи (1,5 с): если закрытые скрыты — растворяется и схлопывается,
// если видны — бледнеет до «призрака». Пока идёт анимация, узел держится видимым классом .fading
let fadingTaskId = null;
const FADE_MS = 1500;

async function fadeOutTask(taskId, reload = true) {
  fadingTaskId = taskId;
  if (reload) await loadTree();
  const node = document.querySelector(`#tree .node[data-id="${taskId}"]`);
  if (!node) { fadingTaskId = null; return; }
  const ghost = !document.body.classList.contains("hide-done");
  const rows = [...node.querySelectorAll(".row")];
  await Promise.all(rows.map((row) => row.animate(
    [{ opacity: 1 }, { opacity: ghost ? 0.35 : 0 }], { duration: FADE_MS, easing: "ease-in" }).finished));
  if (!ghost) {
    rows.forEach((row) => { row.style.opacity = 0; });
    await node.animate([{ height: `${node.offsetHeight}px` }, { height: "0px" }],
      { duration: 250, easing: "ease-out" }).finished;
  }
  fadingTaskId = null;
  rows.forEach((row) => { row.style.opacity = ""; });
  node.classList.remove("fading");
}

// Своё окно подтверждения вместо системного confirm: Enter — подтвердить, Esc или клик мимо — отмена.
// Возвращает Promise<true/false>
function confirmDialog({ title, text = "", ok = t("Да"), danger = false, cancel = t("Отмена") }) {
  return new Promise((resolve) => {
    const backdrop = el("div", "dialog-backdrop");
    const box = el("div", "dialog");
    box.setAttribute("role", "dialog");
    box.append(el("div", "dialog-title", title));
    if (text) box.append(el("div", "dialog-text", text));
    const buttons = el("div", "dialog-buttons");
    const cancelBtn = el("button", "btn", cancel ?? "");
    const okBtn = el("button", danger ? "btn btn-danger" : "btn btn-primary", `${ok} ⏎`);
    if (cancel) buttons.append(cancelBtn);
    buttons.append(okBtn);
    box.append(buttons);
    backdrop.append(box);
    document.body.append(backdrop);
    const previous = document.activeElement;
    okBtn.focus();

    const finish = (answer) => {
      window.removeEventListener("keydown", onKey, true);
      backdrop.remove();
      previous?.focus?.();
      resolve(answer);
    };
    // Клавиши ловим раньше всех (Esc не должен закрыть ещё и редактор)
    const onKey = (event) => {
      if (event.key === "Enter") finish(document.activeElement !== cancelBtn);
      else if (event.key === "Escape") finish(false);
      else if (event.key === "Tab") (cancel && document.activeElement === okBtn ? cancelBtn : okBtn).focus();
      else return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    window.addEventListener("keydown", onKey, true);
    okBtn.addEventListener("click", () => finish(true));
    cancelBtn.addEventListener("click", () => finish(false));
    backdrop.addEventListener("mousedown", (event) => { if (event.target === backdrop) finish(false); });
  });
}

// Сообщение в окне сайта вместо системного alert: одна кнопка «Понятно» (Enter, Esc или клик мимо)
function notify(text, title = t("Не получилось")) {
  return confirmDialog({ title, text: t(text), ok: t("Понятно"), cancel: null });
}

// Удалить ветку после подтверждения с числом задач
async function deleteTask(task) {
  const n = countNodes(task);
  const yes = await confirmDialog({
    title: t("Удалить «{title}»?", { title: task.title }),
    text: n > 1 ? t("Вместе с ней удалятся все задачи внутри: {n}.", { n: n - 1 }) : "",
    ok: t("Удалить"), danger: true,
  });
  if (yes) act(() => api(`/tasks/${task.id}`, { method: "DELETE" }));
}

// Строки добавления задач. Постоянная — всегда видна в конце каждого верхнего узла списка
// (milestone или задача в «Показать отдельно»). Временная — под любой задачей по «+».
// Умный синтаксис (! *5 :: …); Enter создаёт и курсор остаётся в той же строке для следующей задачи
let subInputParentId = null;
let refocusParentId = null;

function makeAddRow(parentId, persistent, parentTitle) {
  const form = el("form", persistent ? "sub-input persistent" : "sub-input");
  form.dataset.parent = parentId;
  const input = el("input");
  input.placeholder = persistent
    ? t("Новая задача в «{title}» — Enter", { title: parentTitle })
    : t("Новая подзадача — Enter и следующая, Esc — закрыть");
  input.autocomplete = "off";
  form.append(el("span", "sub-plus", "+"), input);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const parsed = parseQuick(input.value);
    if (!parsed.title) return;
    try {
      await api("/tasks", { method: "POST", body: {
        title: parsed.title, parent_id: parentId, done_criteria: parsed.criteria,
        priority: parsed.priority, story_points: parsed.points ?? 1, repeat_target: parsed.repeat,
        due_date: parsed.due,
      } });
    } catch (err) {
      notify(err.message);
      return;
    }
    refocusParentId = parentId;
    await loadTree();
  });
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (persistent) input.blur(); else closeSubInput();
  });
  if (!persistent) {
    input.addEventListener("blur", () => {
      setTimeout(() => {
        if (input.isConnected && !input.value.trim() && document.activeElement !== input) closeSubInput();
      }, 150);
    });
  }
  return form;
}

// Расставить строки добавления после перерисовки списка и вернуть курсор, если только что создавали
function placeAddRows() {
  treeEl.querySelectorAll(".sub-input").forEach((form) => form.remove());
  // Постоянная строка — у верхних узлов и у каждой открытой задачи, у которой уже есть подзадачи
  const roots = [...treeEl.querySelectorAll(":scope > .node")];
  for (const node of treeEl.querySelectorAll(".node")) {
    const task = findTask(currentTrees, Number(node.dataset.id))?.task;
    const isRoot = roots.includes(node);
    if (task && task.status !== "done" && (isRoot || task.children.length > 0)) {
      node.querySelector(":scope > .children").append(makeAddRow(task.id, true, task.title));
    }
  }
  if (subInputParentId !== null && !treeEl.querySelector(`.sub-input.persistent[data-parent="${subInputParentId}"]`)) {
    const node = treeEl.querySelector(`.node[data-id="${subInputParentId}"]`);
    if (node) {
      node.classList.remove("collapsed");
      node.querySelector(":scope > .children").append(makeAddRow(subInputParentId, false));
    } else {
      subInputParentId = null;
    }
  }
  const focusId = refocusParentId ?? subInputParentId;
  refocusParentId = null;
  if (focusId !== null) treeEl.querySelector(`.sub-input[data-parent="${focusId}"] input`)?.focus();
}

// «+» у задачи: открыть под ней строку новой подзадачи (у верхнего узла — просто курсор в постоянную строку)
function openSubInput(parentId) {
  subInputParentId = parentId;
  // Свёрнутую ветку разворачиваем, иначе строка ввода окажется внутри скрытых детей
  collapsed.delete(parentId);
  saveSet("collapsed", collapsed);
  treeEl.querySelector(`.node[data-id="${parentId}"]`)?.classList.remove("collapsed");
  placeAddRows();
}

function closeSubInput() {
  subInputParentId = null;
  treeEl.querySelector(".sub-input:not(.persistent)")?.remove();
}

// Кнопка «+» в строке (видна при наведении): открыть поле новой подзадачи
function renderAddSub(task) {
  const button = el("button", "add-sub", t("+ подзадача"));
  button.title = t("Добавить подзадачу");
  button.addEventListener("click", () => openSubInput(task.id));
  return button;
}

// Восстановить из бэкапа: выбрать файл → подтвердить → загрузить; после — перечитать всё
document.getElementById("backup-file").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  const yes = await confirmDialog({
    title: t("Восстановить из «{name}»?", { name: file.name }),
    text: t("Все текущие задачи, доски и награды заменятся данными из файла. Копия текущей базы останется на сервере."),
    ok: t("Восстановить"), danger: true,
  });
  if (!yes) return;
  const form = new FormData();
  form.append("file", file);
  const resp = await fetch("/api/restore", { method: "POST", body: form });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    notify(t(`${data.error ?? resp.status}`), t("Не восстановлено"));
    return;
  }
  for (const key of ["history", "collapsed", "graphCollapsed"]) {
    try { localStorage.removeItem(key); } catch {}
  }
  await notify(t("Задач: {tasks}, наград: {rewards}.", data.restored), t("Восстановлено"));
  location.hash = "#/list";
  location.reload();
});

// «Удалить все данные»: подтверждение словом, затем удаление на сервере и сброс состояния вида в браузере
document.getElementById("reset-all").addEventListener("click", async () => {
  const answer = prompt(
    t("Это удалит ВСЕ milestones, задачи, награды и историю баллов.\nВернуть можно только из бэкапа.\n\nЧтобы подтвердить, напиши: удалить"));
  if (answer === null) return;
  if (answer.trim().toLowerCase() !== t("удалить")) {
    notify(t("Нужно написать слово «удалить»."), t("Не удалено"));
    return;
  }
  try {
    await api("/reset", { method: "POST", body: { confirm: "удалить" } });
  } catch (err) {
    notify(err.message);
    return;
  }
  for (const key of ["history", "collapsed", "graphCollapsed", "graphBranchDone"]) {
    try { localStorage.removeItem(key); } catch {}
  }
  location.hash = "#/list";
  location.reload();
});

// Кнопка «+ Задача» в шапке — мастер создания
document.getElementById("add-task").addEventListener("click", () => openWizard());

// Клавиша N — в строку ввода новой задачи в шапке (вне полей ввода, с любого экрана)
document.addEventListener("keydown", (event) => {
  if (event.code !== "KeyN" || event.metaKey || event.ctrlKey || event.altKey || isTyping(event)) return;
  event.preventDefault();
  document.querySelector("#quick-add input").focus();
});

// Переключатель закрытых: состояние помнится в браузере
function initShowDone() {
  try {
    showDoneEl.checked = localStorage.getItem("showDone") !== "false";
  } catch {}
  const apply = () => document.body.classList.toggle("hide-done", !showDoneEl.checked);
  showDoneEl.addEventListener("change", () => {
    apply();
    try { localStorage.setItem("showDone", showDoneEl.checked); } catch {}
  });
  apply();
}

// Печатает ли сейчас пользователь: поле ввода, выпадающий список или редактор описания
function isTyping(event) {
  const target = event.target;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

// Показать/скрыть панель: на компьютере — закрепить/компактный режим, на телефоне — выдвинуть/убрать
function togglePanel() {
  if (phoneQuery.matches) setDrawer(!document.body.classList.contains("drawer-open"));
  else setLayout(document.body.classList.contains("compact") ? "sidebar" : "compact");
}

// Горячие клавиши по физической клавише (работают в любой раскладке):
// G — граф, L — список, K — канбан, M — материалы, S — настройки, T — день/ночь, [ — панель; ⌘G — граф, ⌘\ — панель (откуда угодно)
document.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.code === "KeyG") {
    event.preventDefault();
    location.hash = "#/graph";
    return;
  }
  if ((event.metaKey || event.ctrlKey) && event.code === "Backslash") {
    event.preventDefault();
    togglePanel();
    return;
  }
  if (event.metaKey || event.ctrlKey || event.altKey || event.repeat || isTyping(event)) return;
  if (event.code === "KeyG") location.hash = "#/graph";
  if (event.code === "KeyL") location.hash = "#/list";
  if (event.code === "KeyK") location.hash = "#/board";
  if (event.code === "KeyS") location.hash = "#/settings";
  if (event.code === "KeyM") location.hash = "#/materials";
  if (event.code === "KeyA") location.hash = "#/activity";
  if (event.code === "KeyT") document.getElementById("theme-toggle").click();
  if (event.code === "BracketLeft") togglePanel();
});

window.addEventListener("hashchange", route);
document.addEventListener("DOMContentLoaded", route);

initShowDone();
applyTheme(document.documentElement.dataset.theme || "dark");
loadTree().catch((err) => treeEl.replaceChildren(el("p", "empty", t("Ошибка: {message}", { message: err.message }))));
