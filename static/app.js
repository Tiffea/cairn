const treeEl = document.getElementById("tree");
const showDoneEl = document.getElementById("show-done");
const menuEl = document.getElementById("menu");
const POINTS = [0, 1, 2, 3, 5, 8, 13];
const collapsed = new Set(loadSet("collapsed"));
const treeListeners = [];
const themeListeners = [];
let currentTrees = [];
let menuTask = null;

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

// Вид узла: milestone — светло-серый, задачи — серые, законченные — тёмно-зелёные; k (0..1) — доля веса для размера
function nodeLook(task, depth, maxW) {
  const done = task.status === "done";
  if (depth === 0) return { color: cssVar(done ? "--done" : "--stone"), k: 1, root: true };
  const k = maxW ? Math.sqrt(task.weight) / Math.sqrt(maxW) : 0;
  return { color: cssVar(done ? "--done" : "--node"), k, root: false };
}

// Процент для показа: целое число или «—» при нулевом весе
function formatPercent(percent) {
  return percent === null ? "—" : `${Math.round(percent)}%`;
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
  check.title = task.status === "done" ? "Открыть снова" : "Закрыть";
  check.addEventListener("click", () => toggleDone(task));
  return check;
}

// Кнопка «⋯»: открыть меню действий под ней
function renderMore(task) {
  const more = el("button", "more", "⋯");
  more.addEventListener("click", (event) => {
    event.stopPropagation();
    openMenu(task, more);
  });
  return more;
}

// Узел дерева: строка и дети рекурсивно; maxW — самый большой вес в milestone
function renderNode(task, depth, maxW = maxWeight(task)) {
  const node = el("div", `node ${levelClass(depth)}`);
  const look = nodeLook(task, depth, maxW);
  node.style.setProperty("--color", look.color);
  node.dataset.id = task.id;
  if (task.status === "done") node.classList.add("done");
  if (collapsed.has(task.id)) node.classList.add("collapsed");

  const row = el("div", "row");
  const bar = el("div", "bar");
  const fill = el("div", "fill");
  fill.style.width = `${task.percent ?? 0}%`;
  bar.append(fill);
  const title = el("span", "title", task.title);
  title.addEventListener("click", () => openEditor(task));
  row.append(renderArrow(task, node), renderCheck(task), title,
             bar, el("span", "percent", formatPercent(task.percent)), renderMore(task));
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
  currentTrees = trees;
  renderAll();
}

// Нарисовать список и оповестить другие виды по уже загруженным деревьям
function renderAll() {
  treeEl.replaceChildren(...currentTrees.map((tree) => renderNode(tree, 0)));
  if (!currentTrees.length) treeEl.append(el("p", "empty", "Пока нет milestones"));
  for (const listener of treeListeners) listener(currentTrees);
}

// Применить тему: атрибут на <html>, иконка кнопки, перерисовка цветов
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  document.getElementById("theme-toggle").textContent = theme === "light" ? "☾" : "☀";
  for (const listener of themeListeners) listener(theme);
  renderAll();
}

// Кнопка темы: переключить и запомнить
document.getElementById("theme-toggle").addEventListener("click", () => {
  const theme = document.documentElement.dataset.theme === "light" ? "dark" : "light";
  try { localStorage.setItem("theme", theme); } catch {}
  applyTheme(theme);
});

// Переключить вид по адресу (#/list, #/graph, #/graph/<id>, #/branch/<id>); «назад» браузера работает сам
function route() {
  const branch = location.hash.match(/^#\/branch\/(\d+)$/);
  const graph = location.hash.match(/^#\/graph(?:\/(\d+))?$/);
  const view = branch ? "branch" : graph ? "graph" : "list";
  document.body.dataset.view = view;
  for (const tab of document.querySelectorAll(".tab")) {
    tab.classList.toggle("active", tab.dataset.view === view);
  }
  const section = document.getElementById(`view-${view}`);
  section.classList.remove("view-enter");
  void section.offsetWidth;
  section.classList.add("view-enter");
  closeMenu();
  closeGraphMenu();
  if (view === "graph") showGraph(graph[1] ? Number(graph[1]) : null);
  if (view === "branch") showBranch(Number(branch[1]));
}

// Выполнить действие и перерисовать; ошибку показать
async function act(action) {
  try {
    await action();
  } catch (err) {
    alert(err.message);
  }
  await loadTree();
}

// Закрыть/открыть; если внутри открытые — спросить про принудительное закрытие
function toggleDone(task) {
  act(async () => {
    if (task.status === "done") return api(`/tasks/${task.id}/reopen`, { method: "POST" });
    try {
      await api(`/tasks/${task.id}/close`, { method: "POST" });
    } catch (err) {
      if (err.status !== 409) throw err;
      const n = err.data.open_descendants;
      if (confirm(`Внутри «${task.title}» открытых задач: ${n}. Закрыть всё?`)) {
        await api(`/tasks/${task.id}/close`, { method: "POST", body: { force: true } });
      }
    }
  });
}

// Удалить ветку после подтверждения с числом задач
function deleteTask(task) {
  const n = countNodes(task);
  const text = n > 1 ? `Удалить «${task.title}» и всё внутри? Задач: ${n}.` : `Удалить «${task.title}»?`;
  if (confirm(text)) act(() => api(`/tasks/${task.id}`, { method: "DELETE" }));
}

// Форма добавления: название + оценка; Enter — сохранить, Esc — отмена
function showAddForm(container, parentId) {
  container.querySelector(":scope > .add-form")?.remove();
  const form = el("form", "add-form");
  const input = el("input");
  input.placeholder = parentId ? "Новая задача" : "Новый milestone";
  const points = el("select");
  for (const p of POINTS) points.append(new Option(`${p} SP`, p));
  form.append(input, points, el("button", "btn", "Добавить"));

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const title = input.value.trim();
    if (!title) return;
    act(async () => {
      await api("/tasks", {
        method: "POST",
        body: { title, parent_id: parentId, story_points: Number(points.value) },
      });
      form.remove();
    });
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape") form.remove();
  });

  container.append(form);
  input.focus();
}

// Меню действий: показать под кнопкой
function openMenu(task, anchor) {
  menuTask = task;
  const rect = anchor.getBoundingClientRect();
  menuEl.hidden = false;
  const left = Math.min(rect.right - menuEl.offsetWidth, window.innerWidth - menuEl.offsetWidth - 8);
  menuEl.style.left = `${Math.max(8, left + window.scrollX)}px`;
  menuEl.style.top = `${rect.bottom + window.scrollY + 4}px`;
}

// Закрыть меню
function closeMenu() {
  menuEl.hidden = true;
  menuTask = null;
}

// Пункты меню: добавить подзадачу (раскрыв ветку) или удалить
menuEl.addEventListener("click", (event) => {
  const action = event.target.dataset.action;
  const task = menuTask;
  closeMenu();
  if (!task || !action) return;
  if (action === "delete") return deleteTask(task);
  const node = treeEl.querySelector(`.node[data-id="${task.id}"]`);
  node.classList.remove("collapsed");
  collapsed.delete(task.id);
  saveSet("collapsed", collapsed);
  showAddForm(node.querySelector(":scope > .children"), task.id);
});

// Клик вне меню закрывает его
document.addEventListener("click", (event) => {
  if (!menuEl.hidden && !menuEl.contains(event.target)) closeMenu();
});

// Кнопка «+ Milestone» в шапке
document.getElementById("add-milestone").addEventListener("click", () => {
  showAddForm(document.getElementById("add-milestone-slot"), null);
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

window.addEventListener("hashchange", route);
document.addEventListener("DOMContentLoaded", route);

initShowDone();
applyTheme(document.documentElement.dataset.theme || "dark");
loadTree().catch((err) => treeEl.replaceChildren(el("p", "empty", `Ошибка: ${err.message}`)));
