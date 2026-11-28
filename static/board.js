// Канбан: доска milestone — колонки с карточками, перетаскивание, меню колонки, «+ взять задачу»
const boardEl = document.getElementById("board");
const boardTabsEl = document.getElementById("board-milestones");
let boardMilestoneId = null;
let boardData = null;

// Последний открытый milestone доски помнится в браузере
function savedBoardMilestone() {
  try { return Number(localStorage.getItem("boardMilestone")) || null; } catch { return null; }
}

// Показать доску: id из адреса, иначе последний, иначе первый milestone
async function showBoard(id) {
  const ids = currentTrees.map((t) => t.id);
  boardMilestoneId = ids.includes(id) ? id : ids.includes(savedBoardMilestone()) ? savedBoardMilestone() : ids[0] ?? null;
  try { localStorage.setItem("boardMilestone", boardMilestoneId); } catch {}
  renderBoardTabs();
  await loadBoard();
}

// Переключатель milestone над доской
function renderBoardTabs() {
  boardTabsEl.replaceChildren(...currentTrees.map((tree) => {
    const tab = el("a", tree.id === boardMilestoneId ? "board-tab on" : "board-tab", tree.title);
    tab.href = `#/board/${tree.id}`;
    return tab;
  }));
}

async function loadBoard() {
  if (boardMilestoneId === null) {
    boardEl.replaceChildren(el("p", "empty", t("Сначала создай milestone")));
    return;
  }
  boardData = await api(`/milestones/${boardMilestoneId}/board`);
  renderBoard();
}

// Выполнить запрос к доске и перерисовать; ошибку показать
async function boardAct(action) {
  try {
    const result = await action();
    if (result?.columns) { boardData = result; renderBoard(); } else await loadBoard();
  } catch (err) {
    notify(err.message);
    await loadBoard();
  }
  await loadTree();
}

function renderBoard() {
  const columns = boardData.columns.map(renderColumn);
  const add = el("button", "board-add-col", t("+ колонка"));
  add.addEventListener("click", addColumn);
  boardEl.replaceChildren(...columns, add);
  if (typeof applyBoardFilter === "function") applyBoardFilter();
}

// Колонка: заголовок (название, «2/3», меню ⋯), карточки, «+ взять задачу»
function renderColumn(column) {
  // Колонка тем выглядит иначе: в ней большие задачи с подзадачами
  const col = el("section", `board-col${column.is_done ? " done-col" : ""}${column.role === "topic" ? " topic-col" : ""}`);
  col.dataset.id = column.id;
  const full = column.wip_limit && column.count >= column.wip_limit;
  const head = el("div", "col-head");
  head.append(el("span", "col-title", column.title));
  if (column.is_done) head.append(el("span", "col-done-mark", "✓"));
  // Метка роли — только если название колонки само её не называет («Тема», «Подзадачи»)
  const roleNames = { topic: t("темы"), children: t("подзадачи тем") };
  const ownName = { topic: t("тема"), children: t("подзадачи") };
  if (column.role && column.title.trim().toLowerCase() !== ownName[column.role]) {
    head.append(el("span", "col-role", roleNames[column.role]));
  }
  const count = el("span", full ? "col-count full" : "col-count",
    column.wip_limit ? `${column.count}/${column.wip_limit}` : String(column.count));
  count.title = column.wip_limit ? t("Задач / лимит") : t("Задач");
  const menu = el("button", "col-menu-btn", "⋯");
  menu.title = t("Настроить колонку");
  menu.addEventListener("click", (event) => openColumnMenu(column, event.currentTarget));
  head.append(count, menu);

  const cards = el("div", "col-cards");
  cards.append(...column.tasks.map(renderCard));
  col.append(head, cards);
  if (!column.is_done) col.append(renderTakeRow(column, full));
  return col;
}

// Карточка: название, путь, срок, оценка, приоритет, повторы; клик — редактор, тянуть — перенос
function renderCard(card) {
  const item = el("div", card.status === "done" ? "card done" : "card");
  item.dataset.id = card.id;
  const title = el("div", "card-title", card.title);
  if (card.priority) title.prepend(el("span", "card-prio", "⚑ "));
  item.append(title);
  if (card.path.length) item.append(el("div", "card-path", card.path.join(" › ")));
  const meta = el("div", "card-meta");
  // Тема: крупнее, с полоской прогресса по подзадачам
  if (card.children) {
    item.classList.add("topic");
    const progress = el("div", "card-progress");
    const fill = el("div", "card-progress-fill");
    fill.style.width = `${(card.children_done / card.children) * 100}%`;
    progress.append(fill);
    item.append(progress);
    meta.append(el("span", "card-repeat", t("подзадачи {done}/{all}", { done: card.children_done, all: card.children })));
  }
  if (card.due_date) meta.append(renderDue(card));
  if (card.repeat_target) meta.append(el("span", "card-repeat", `${Math.min(card.repeat_done, card.repeat_target)}/${card.repeat_target}`));
  // Оценка — только у обычных задач (вес темы считается по подзадачам)
  if (!card.children) meta.append(el("span", "card-sp", `${card.actual_points ?? card.story_points}`));
  item.append(meta);
  item.addEventListener("click", () => {
    if (item.dataset.dragged) { delete item.dataset.dragged; return; }
    const found = findTask(currentTrees, card.id);
    if (found) openEditor(found.task);
  });
  item.addEventListener("pointerdown", (event) => startCardDrag(event, item, card));
  item.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    openTaskMenu(card.id, event.clientX, event.clientY);
  });
  return item;
}

// --- Перетаскивание карточек: мышь — сразу после сдвига на 5 px, палец — после удержания 0,35 с ---
let drag = null;

function startCardDrag(event, item, card) {
  if (event.button !== 0) return;
  const start = { x: event.clientX, y: event.clientY };
  const touch = event.pointerType === "touch";
  let holdTimer = touch ? setTimeout(() => begin(event), 350) : null;

  const onMove = (e) => {
    if (drag) return moveDrag(e);
    const moved = Math.hypot(e.clientX - start.x, e.clientY - start.y) > 5;
    if (touch && moved) cleanup();            // палец поехал раньше удержания — это прокрутка
    else if (!touch && moved) begin(e);
  };
  const onUp = (e) => {
    const wasDragging = Boolean(drag);
    cleanup();
    if (wasDragging) finishDrag(e);
  };
  const cleanup = () => {
    clearTimeout(holdTimer);
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onUp);
  };
  function begin(e) {
    clearTimeout(holdTimer);
    const box = item.getBoundingClientRect();
    const ghost = item.cloneNode(true);
    ghost.classList.add("card-ghost");
    ghost.style.width = `${box.width}px`;
    document.body.append(ghost);
    const placeholder = el("div", "card-placeholder");
    placeholder.style.height = `${box.height}px`;
    item.after(placeholder);
    item.classList.add("card-hidden");
    item.dataset.dragged = "1";
    drag = { card, item, ghost, placeholder, dx: e.clientX - box.left, dy: e.clientY - box.top, target: null };
    document.body.classList.add("dragging-card");
    moveDrag(e);
  }
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onUp);
}

// Колонка под курсором и место в ней; в полную чужую колонку не пускаем
function moveDrag(e) {
  e.preventDefault?.();
  drag.ghost.style.left = `${e.clientX - drag.dx}px`;
  drag.ghost.style.top = `${e.clientY - drag.dy}px`;
  const col = document.elementFromPoint(e.clientX, e.clientY)?.closest(".board-col");
  boardEl.querySelectorAll(".board-col.drop-blocked").forEach((c) => c.classList.remove("drop-blocked"));
  if (!col) return;
  const column = boardData.columns.find((c) => String(c.id) === col.dataset.id);
  const own = column.id === drag.card.board_column_id;
  if (!own && column.wip_limit && column.count >= column.wip_limit) {
    col.classList.add("drop-blocked");
    drag.target = null;
    return;
  }
  const list = col.querySelector(".col-cards");
  const others = [...list.querySelectorAll(".card:not(.card-hidden)")];
  const index = others.findIndex((c) => {
    const box = c.getBoundingClientRect();
    return e.clientY < box.top + box.height / 2;
  });
  if (index < 0) list.append(drag.placeholder); else others[index].before(drag.placeholder);
  drag.target = { column, index: index < 0 ? others.length : index };
}

function finishDrag() {
  const { item, ghost, placeholder, target, card } = drag;
  drag = null;
  // метка «тащили» гасит только клик, который браузер шлёт сразу после отпускания
  setTimeout(() => delete item.dataset.dragged, 0);
  document.body.classList.remove("dragging-card");
  boardEl.querySelectorAll(".drop-blocked").forEach((c) => c.classList.remove("drop-blocked"));
  ghost.remove();
  if (!target) {
    placeholder.remove();
    item.classList.remove("card-hidden");
    return;
  }
  placeholder.replaceWith(item);
  item.classList.remove("card-hidden");
  const closing = target.column.is_done && card.status === "open";
  const from = card.board_column_id;
  boardAct(() => api(`/tasks/${card.id}/board`, { method: "POST", body: { column_id: target.column.id, index: target.index } }))
    .then(() => {
      // Закрыл перетаскиванием — можно вернуть: задача откроется и встанет в прежнюю колонку
      if (closing) showUndo(t("«{title}» закрыта", { title: card.title }), () => api(`/tasks/${card.id}/board`, { method: "POST", body: { column_id: from } }));
    });
}

// --- «+ взять задачу»: поиск по открытым задачам milestone без подзадач, которых ещё нет на доске ---
function renderTakeRow(column, full) {
  const row = el("div", "col-take");
  const button = el("button", "col-take-btn", full ? t("лимит колонки") : t("+ взять задачу"));
  button.disabled = Boolean(full);
  button.addEventListener("click", () => openTakeSearch(column, row));
  row.append(button);
  return row;
}

// Кого можно взять: задачи milestone без внуков, которых нет на доске; закрытые тоже (возьмёшь — откроется).
// Порядок: открытые со сроком, открытые, закрытые
function boardCandidates(query) {
  const tree = currentTrees.find((t) => t.id === boardMilestoneId);
  const result = [];
  const walk = (task, path) => {
    const noGrandchildren = !task.children.some((child) => child.children.length);
    if (path.length && noGrandchildren && task.board_column_id === null) {
      result.push({ task, path: path.slice(1).join(" › ") });
    }
    task.children.forEach((child) => walk(child, [...path, task.title]));
  };
  if (tree) walk(tree, []);
  const q = query.trim().toLowerCase();
  const rank = ({ task }) => (task.status === "done" ? 2 : task.due_date ? 0 : 1);
  return result.filter(({ task, path }) => `${task.title} ${path}`.toLowerCase().includes(q))
    .sort((a, b) => rank(a) - rank(b)).slice(0, 30);
}

function openTakeSearch(column, row) {
  const input = el("input", "take-input");
  input.placeholder = t("Найти задачу — Enter взять, Esc отмена");
  const list = el("ul", "parent-list take-list");
  row.replaceChildren(input, list);
  let items = [];
  let index = 0;
  const render = () => {
    items = boardCandidates(input.value);
    index = Math.min(index, Math.max(0, items.length - 1));
    list.replaceChildren(...items.map(({ task, path }, i) => {
      const li = el("li", i === index ? "selected" : "");
      li.append(el("span", "", task.title));
      const notes = [path, task.due_date ? t("срок: {due}", { due: describeDue(task.due_date).text }) : t("без срока")];
      if (task.children.length) notes.push(t("тема, подзадач: {n}", { n: task.children.length }));
      if (task.status === "done") notes.push(t("закрыта — откроется"));
      const sub = el("span", "path", notes.filter(Boolean).join(" · "));
      if (task.status === "done") li.classList.add("take-done");
      li.append(sub);
      li.addEventListener("mousedown", (event) => { event.preventDefault(); take(task); });
      return li;
    }));
    if (!items.length) list.append(el("li", "path", t("Нет подходящих задач без подзадач")));
  };
  const close = () => { row.replaceWith(renderTakeRow(column, false)); };
  const take = async (task) => {
    if (!(await takeToBoard(task, column.id))) return input.isConnected && input.focus();
    await loadBoard();
  };
  input.addEventListener("input", () => { index = 0; render(); });
  input.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      index = (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % Math.max(1, items.length);
      render();
    } else if (event.key === "Enter" && items[index]) {
      event.preventDefault();
      take(items[index].task);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  });
  input.addEventListener("blur", () => setTimeout(() => { if (row.isConnected && !document.querySelector(".dialog")) close(); }, 150));
  render();
  input.focus();
}

// Спросить срок (обязателен для доски); Esc — отмена → null
function askDue(title) {
  return pickDue({ title: t("Нужен срок"), text: t("Чтобы взять «{title}» на доску, поставь срок.", { title }) });
}

// Окно выбора срока: сегодня / завтра / через 3 дня / через неделю / другая дата; если срок уже есть —
// ещё «убрать срок». Возвращает дату ГГГГ-ММ-ДД, "" (убрать) или null (отмена: Esc, клик мимо)
function pickDue({ title, text = "", current = null }) {
  return new Promise((resolve) => {
    const backdrop = el("div", "dialog-backdrop");
    const box = el("div", "dialog");
    box.append(el("div", "dialog-title", title));
    if (text) box.append(el("div", "dialog-text", text));
    const options = el("div", "due-options");
    const shift = (days) => { const d = new Date(); d.setDate(d.getDate() + days); return isoDate(d); };
    const finish = (value) => { window.removeEventListener("keydown", onKey, true); backdrop.remove(); resolve(value); };
    [[t("Сегодня"), 0], [t("Завтра"), 1], [t("Через 3 дня"), 3], [t("Через неделю"), 7]].forEach(([label, days], i) => {
      const value = shift(days);
      const b = el("button", value === current ? "due-option on" : "due-option");
      // справа — день недели и число, например «пн, 30 нояб.»
      const [y, m, d] = value.split("-").map(Number);
      b.append(el("span", "", label), el("span", "due-option-date",
        new Date(y, m - 1, d).toLocaleDateString(LOCALE, { weekday: "short", day: "numeric", month: "short" })));
      b.addEventListener("click", () => finish(value));
      options.append(b);
      if (i === 0) setTimeout(() => b.focus());
    });
    // Другая дата: поле календаря
    const other = el("label", "due-option");
    other.append(el("span", "", t("Другая дата")));
    const date = el("input", "due-input");
    date.type = "date";
    if (current) date.value = current;
    date.addEventListener("change", () => date.value && finish(date.value));
    other.append(date);
    options.append(other);
    box.append(options);

    const buttons = el("div", "dialog-buttons");
    if (current) {
      const clear = el("button", "btn", t("Убрать срок"));
      clear.addEventListener("click", () => finish(""));
      buttons.append(clear);
    }
    const cancel = el("button", "btn", t("Отмена"));
    cancel.addEventListener("click", () => finish(null));
    buttons.append(cancel);
    box.append(buttons);
    backdrop.append(box);
    document.body.append(backdrop);
    const onKey = (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      finish(null);
    };
    window.addEventListener("keydown", onKey, true);
    backdrop.addEventListener("mousedown", (event) => { if (event.target === backdrop) finish(null); });
  });
}

// --- Колонки: добавить, меню (название, лимит, «готово», порядок, удалить) ---
async function addColumn() {
  const position = boardData.columns.length;
  await boardAct(() => api(`/milestones/${boardMilestoneId}/columns`, { method: "POST", body: { title: t("Колонка {n}", { n: position + 1 }) } }));
  const last = boardEl.querySelectorAll(".board-col");
  const column = boardData.columns.at(-1);
  if (column) openColumnMenu(column, last[last.length - 1].querySelector(".col-menu-btn"), true);
}

const columnMenu = el("div", "task-menu col-menu");
columnMenu.hidden = true;
document.body.append(columnMenu);

function closeColumnMenu() { columnMenu.hidden = true; }

function openColumnMenu(column, anchor, focusTitle = false) {
  const save = (body) => boardAct(() => api(`/columns/${column.id}`, { method: "PATCH", body }));
  const rows = [];
  const line = (label, ...content) => {
    const row = el("div", "task-menu-row");
    row.append(el("span", "task-menu-label", label), ...content);
    rows.push(row);
  };

  const title = el("input", "col-input");
  title.value = column.title;
  const saveTitle = () => {
    const value = title.value.trim();
    if (value && value !== column.title) { column.title = value; save({ title: value }); }
  };
  title.addEventListener("keydown", (event) => { if (event.key === "Enter") { saveTitle(); closeColumnMenu(); } });
  title.addEventListener("blur", saveTitle);
  line(t("Название"), title);

  const limit = el("input", "col-input col-limit");
  limit.type = "number";
  limit.min = "1";
  limit.placeholder = t("нет");
  limit.value = column.wip_limit ?? "";
  limit.addEventListener("change", () => {
    const value = limit.value.trim() === "" ? null : Math.round(Number(limit.value));
    if (value === null || value >= 1) save({ wip_limit: value });
  });
  line(t("Лимит задач"), limit);

  const done = el("input", "switch");
  done.type = "checkbox";
  done.checked = column.is_done;
  done.title = t("Задача в этой колонке считается выполненной");
  done.addEventListener("change", () => save({ is_done: done.checked }));
  line(t("Выполненные"), done);

  const role = createSegmented(el("span"), [
    { value: null, label: t("обычная") }, { value: "topic", label: t("темы") }, { value: "children", label: t("подзадачи") }],
    (value) => save({ role: value }));
  role.set(column.role ?? null);
  role.element.title = t("Взятая задача с подзадачами встаёт в колонку тем, её подзадачи — в колонку подзадач");
  line(t("Роль"), role.element);

  const ids = boardData.columns.map((c) => c.id);
  const at = ids.indexOf(column.id);
  const shiftBox = el("div", "task-menu-due");
  for (const [label, step] of [[t("← влево"), -1], [t("вправо →"), 1]]) {
    const b = el("button", "chip-btn", label);
    b.disabled = at + step < 0 || at + step >= ids.length;
    b.addEventListener("click", () => {
      [ids[at], ids[at + step]] = [ids[at + step], ids[at]];
      closeColumnMenu();
      boardAct(() => api(`/milestones/${boardMilestoneId}/columns/order`, { method: "POST", body: { ids } }));
    });
    shiftBox.append(b);
  }
  line(t("Порядок"), shiftBox);

  const remove = el("button", "row-delete", t("✕ удалить колонку"));
  remove.addEventListener("click", async () => {
    closeColumnMenu();
    const yes = await confirmDialog({
      title: t("Удалить колонку «{title}»?", { title: column.title }),
      text: column.count ? t("Задачи из неё ({n}) уйдут с доски, но останутся в списке.", { n: column.count }) : "",
      ok: t("Удалить"), danger: true,
    });
    if (yes) boardAct(() => api(`/columns/${column.id}`, { method: "DELETE" }));
  });
  rows.push(remove);

  columnMenu.replaceChildren(...rows);
  columnMenu.hidden = false;
  const box = anchor.getBoundingClientRect();
  const { width } = columnMenu.getBoundingClientRect();
  columnMenu.style.left = `${Math.max(8, Math.min(box.right - width, innerWidth - width - 8))}px`;
  columnMenu.style.top = `${box.bottom + 6}px`;
  if (focusTitle) { title.focus(); title.select(); }
}

document.addEventListener("pointerdown", (event) => {
  if (!columnMenu.hidden && !columnMenu.contains(event.target) && !event.target.closest(".col-menu-btn")) closeColumnMenu();
}, true);
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !columnMenu.hidden) { closeColumnMenu(); event.stopImmediatePropagation(); }
}, true);

// Список поменялся (редактор, кружок, MCP) — перечитать доску, если она на экране
// (при первом открытии сразу на #/board задачи ещё не загружены — тогда выбираем milestone сейчас)
treeListeners.push(() => {
  if (document.body.dataset.view !== "board" || drag) return;
  if (!currentTrees.some((t) => t.id === boardMilestoneId)) {
    const m = location.hash.match(/^#\/board\/(\d+)$/);
    showBoard(m ? Number(m[1]) : null);
    return;
  }
  renderBoardTabs();
  loadBoard();
});
