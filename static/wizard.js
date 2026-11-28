const wizardEl = document.getElementById("wizard");
const wizardForm = document.getElementById("wizard-form");
const parentListEl = wizardForm.querySelector(".parent-list");
const quickAddEl = document.getElementById("quick-add");
quickAddEl.elements.title.dataset.hash = "";
const quickChipsEl = document.getElementById("quick-chips");
let wizardParentId = null;
let parentItems = [];
let wizardRepeat = null;
let wizardDue = null;
const pointsPicker = createSegmented(document.getElementById("wizard-points"),
  SCALE.map((p) => ({ value: p, label: String(p) })));

// Все задачи плоским списком с путём «Milestone › Проект» — для поиска родителя
function flatTasks(trees) {
  const result = [];
  const walk = (task, path) => {
    result.push({ id: task.id, title: task.title, path: path.join(" › "), done: task.status === "done" });
    task.children.forEach((child) => walk(child, [...path, task.title]));
  };
  trees.forEach((tree) => walk(tree, []));
  return result;
}

// Подходящие открытые задачи по запросу: сначала точное совпадение, потом начало названия, потом вхождение
function findParents(query) {
  const q = query.trim().toLowerCase();
  const score = (t) => {
    const title = t.title.toLowerCase();
    if (!q) return 3;
    if (title === q) return 0;
    if (title.startsWith(q)) return 1;
    if (title.includes(q)) return 2;
    return `${t.path} ${t.title}`.toLowerCase().includes(q) ? 3 : 9;
  };
  return flatTasks(currentTrees).filter((t) => !t.done)
    .map((t) => ({ ...t, score: score(t) }))
    .filter((t) => t.score < 9)
    .sort((a, b) => a.score - b.score || a.title.length - b.title.length)
    .slice(0, 50);
}

// Срок из строки: сегодня / завтра / ДД.ММ / ДД.ММ.ГГГГ; дата без года, которая уже прошла, — в следующем году
function parseDue(text) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const word = text.toLowerCase();
  if (word === "сегодня" || word === "today") return isoDate(today);
  if (word === "завтра" || word === "tomorrow") return isoDate(new Date(today.getTime() + 86400000));
  const m = word.match(/^(\d{1,2})\.(\d{1,2})(?:\.(\d{2,4}))?$/);
  if (!m) return null;
  let year = m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : today.getFullYear();
  let due = new Date(year, Number(m[2]) - 1, Number(m[1]));
  if (due.getMonth() !== Number(m[2]) - 1) return null;
  if (!m[3] && due < today) due = new Date(year + 1, Number(m[2]) - 1, Number(m[1]));
  return isoDate(due);
}

// Разобрать строку: ! приоритет, ^ milestone, #родитель, *5 оценка, x5 повторов, @5.12 срок, :: когда сделано; остальное — цель
function parseQuick(text) {
  const result = { title: "", criteria: null, priority: false, milestone: false, points: null, parentQuery: null,
                   repeat: null, due: null };
  const cut = text.indexOf("::");
  if (cut >= 0) {
    result.criteria = text.slice(cut + 2).trim() || null;
    text = text.slice(0, cut);
  }
  const words = [];
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const points = word.match(/^\*(\d+)$/);
    const repeat = word.match(/^[xх×](\d+)$/i);
    const due = word.startsWith("@") ? parseDue(word.slice(1)) : null;
    if (word === "!") result.priority = true;
    else if (due) result.due = due;
    else if (repeat && Number(repeat[1]) >= 2 && Number(repeat[1]) <= 100) result.repeat = Number(repeat[1]);
    else if (word === "^") result.milestone = true;
    else if (points && POINTS.includes(Number(points[1]))) result.points = Number(points[1]);
    else if (word.startsWith("#") && word.length > 1) result.parentQuery = word.slice(1).replaceAll("_", " ");
    else words.push(word);
  }
  result.title = words.join(" ");
  return result;
}

// Родитель для разобранной строки: найденный по #, иначе открытая в фокусе задача
function resolveParent(parsed) {
  if (parsed.milestone) return null;
  if (parsed.parentQuery) return findParents(parsed.parentQuery)[0] ?? null;
  const focus = typeof listFocusId === "number" ? flatTasks(currentTrees).find((t) => t.id === listFocusId) : null;
  return focus ?? null;
}

// Умный синтаксис при переименовании уже созданной задачи: из текста берутся название и свойства.
// Возвращает поля для PATCH, куда перенести (undefined — никуда, null — в корень) и что распознано словами
function smartRename(task, text) {
  const parsed = parseQuick(text);
  const fields = {};
  const notes = [];
  if (parsed.title && parsed.title !== task.title) fields.title = parsed.title;
  if (parsed.priority) { fields.priority = true; notes.push(t("приоритет")); }
  if (parsed.points !== null && !task.children.length) { fields.story_points = parsed.points; notes.push(t("оценка {n}", { n: parsed.points })); }
  if (parsed.repeat && !task.children.length) { fields.repeat_target = parsed.repeat; notes.push(`×${parsed.repeat}`); }
  if (parsed.due) { fields.due_date = parsed.due; notes.push(t("срок {due}", { due: describeDue(parsed.due).text })); }
  if (parsed.criteria) { fields.done_criteria = parsed.criteria; notes.push(t("когда сделано")); }
  let moveTo;
  if (parsed.milestone && task.parent_id !== null) { moveTo = null; notes.push(t("теперь milestone")); }
  else if (parsed.parentQuery) {
    const own = subtreeIds(task);
    const parent = findParents(parsed.parentQuery).find((t) => !own.has(t.id));
    if (parent && parent.id !== task.parent_id) { moveTo = parent.id; notes.push(t("в: {title}", { title: parent.title })); }
    else if (!parent) notes.push(t("«{query}» не найдено", { query: parsed.parentQuery }));
  }
  return { fields, moveTo, title: parsed.title || task.title, notes };
}

// Применить умное переименование: сохранить поля, при необходимости перенести; вернуть что распознано
async function applySmartRename(task, text) {
  const { fields, moveTo, notes } = smartRename(task, text);
  if (Object.keys(fields).length) await api(`/tasks/${task.id}`, { method: "PATCH", body: fields });
  if (moveTo !== undefined) await api(`/tasks/${task.id}/move`, { method: "POST", body: { parent_id: moveTo } });
  return notes;
}

// «Таблетки» под строкой: что распознано; пустая строка — подсказка по синтаксису
function renderChips() {
  const text = quickAddEl.elements.title.value;
  if (!text.trim()) {
    quickChipsEl.replaceChildren(el("span", "",
      t("! приоритет · #родитель · *3 оценка · x5 повторов · @5.12 срок · ^ milestone · :: когда сделано · Enter — карточка · ⌘Enter — сразу")));
    return;
  }
  const parsed = parseQuick(text);
  const parent = resolveParent(parsed);
  const chips = [];
  if (parsed.priority) chips.push(el("span", "chip priority", t("⚑ приоритет")));
  if (parsed.milestone) chips.push(el("span", "chip", "◆ milestone"));
  else if (parsed.parentQuery && !parent) chips.push(el("span", "chip warn", t("# «{query}» не найдено", { query: parsed.parentQuery })));
  else if (parent) chips.push(el("span", "chip", t("в: {title}", { title: parent.title })));
  if (parsed.points !== null) chips.push(el("span", "chip", t("оценка {n}", { n: parsed.points })));
  if (parsed.repeat) chips.push(el("span", "chip", t("×{n} повторов", { n: parsed.repeat })));
  if (parsed.due) chips.push(el("span", "chip", t("срок: {due}", { due: describeDue(parsed.due).text })));
  if (parsed.criteria) chips.push(el("span", "chip", t("готово, когда: {text}", { text: parsed.criteria })));
  quickChipsEl.replaceChildren(...chips);
}

// Создать задачу; ошибку вернуть текстом
async function createTask(body) {
  try {
    await api("/tasks", { method: "POST", body });
    await loadTree();
    return "";
  } catch (err) {
    return err.message;
  }
}

// ⌘Enter: создать сразу из строки, без карточки
async function createFromQuick() {
  const parsed = parseQuick(quickAddEl.elements.title.value);
  const parent = resolveParent(parsed);
  if (!parsed.title) return;
  if (!parsed.milestone && !parent) {
    quickChipsEl.replaceChildren(el("span", "chip warn", t("Укажи #родителя или ^ для milestone — или Enter для карточки")));
    return;
  }
  const error = await createTask({
    title: parsed.title, done_criteria: parsed.criteria, priority: parsed.priority,
    parent_id: parsed.milestone ? null : parent.id, story_points: parsed.milestone ? 0 : parsed.points ?? 1,
    repeat_target: parsed.milestone ? null : parsed.repeat, due_date: parsed.due,
  });
  if (error) quickChipsEl.replaceChildren(el("span", "chip warn", error));
  else { quickAddEl.reset(); renderChips(); }
}

// Список родителей в карточке: по поиску, выбранный подсвечен
function renderParents() {
  parentItems = findParents(wizardForm.elements.search.value);
  parentListEl.replaceChildren(...parentItems.map((t) => {
    const li = el("li", t.id === wizardParentId ? "selected" : "");
    li.append(el("span", "", t.title));
    if (t.path) li.append(el("span", "path", t.path));
    li.addEventListener("mousedown", (event) => {
      event.preventDefault();
      chooseParent(t.id);
    });
    return li;
  }));
  if (!parentItems.length) parentListEl.append(el("li", "path", t("Ничего не найдено")));
  parentListEl.querySelector(".selected")?.scrollIntoView({ block: "nearest" });
}

// Выбрать родителя: название — в поле поиска, список закрывается, курсор — на оценку
function chooseParent(id) {
  const chosen = parentItems.find((t) => t.id === id);
  if (!chosen) return;
  wizardParentId = id;
  wizardForm.elements.search.value = chosen.title;
  parentListEl.classList.add("closed");
  pointsPicker.focus();
}

// Открыть список родителей (при вводе или фокусе на поиске)
function openParentList() {
  parentListEl.classList.remove("closed");
  renderParents();
}

// Показать или спрятать выбор родителя (у milestone родителя нет)
function syncMilestone() {
  wizardForm.querySelector(".wizard-parent").classList.toggle("hidden", wizardForm.elements.milestone.checked);
}

// Открыть карточку; prefill — уже известное (из строки или пусто)
function openWizard(prefill = {}) {
  const f = wizardForm.elements;
  wizardForm.reset();
  f.title.value = prefill.title ?? "";
  f.criteria.value = prefill.criteria ?? "";
  f.priority.checked = Boolean(prefill.priority);
  f.milestone.checked = Boolean(prefill.milestone);
  pointsPicker.set(prefill.points ?? 1);
  wizardRepeat = prefill.repeat ?? null;
  wizardDue = prefill.due ?? null;
  const parent = prefill.parent ?? resolveParent({ milestone: false, parentQuery: null });
  wizardParentId = parent?.id ?? null;
  f.search.value = parent ? parent.title : prefill.parentQuery ?? "";
  renderParents();
  parentListEl.classList.toggle("closed", Boolean(parent));
  syncMilestone();
  wizardForm.querySelector(".wizard-error").textContent = "";
  wizardEl.hidden = false;
  (f.title.value ? f.criteria : f.title).focus();
}

// Закрыть карточку
function closeWizard() {
  wizardEl.hidden = true;
}

// Создать из карточки
async function createFromWizard() {
  const f = wizardForm.elements;
  const errorEl = wizardForm.querySelector(".wizard-error");
  if (!f.title.value.trim()) { errorEl.textContent = t("Сформулируй цель"); f.title.focus(); return; }
  if (!f.milestone.checked && wizardParentId === null) {
    errorEl.textContent = t("Выбери, внутри какой задачи она будет");
    f.search.focus();
    return;
  }
  const error = await createTask({
    title: f.title.value.trim(), done_criteria: f.criteria.value.trim() || null, priority: f.priority.checked,
    parent_id: f.milestone.checked ? null : wizardParentId, story_points: f.milestone.checked ? 0 : pointsPicker.get(),
    repeat_target: f.milestone.checked ? null : wizardRepeat, due_date: wizardDue,
  });
  if (error) errorEl.textContent = error;
  else { closeWizard(); quickAddEl.reset(); renderChips(); }
}

// «+» в строке ввода — сразу карточка (с тем, что уже набрано)
quickAddEl.querySelector(".quick-plus").addEventListener("click", () => {
  const parsed = parseQuick(quickAddEl.elements.title.value);
  openWizard({ ...parsed, parent: resolveParent(parsed) });
});

// Строка ввода: таблетки на лету; Enter — карточка с распознанным, ⌘Enter — сразу создать
quickAddEl.elements.title.addEventListener("input", renderChips);
quickAddEl.addEventListener("submit", (event) => event.preventDefault());
quickAddEl.elements.title.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  if (event.metaKey || event.ctrlKey) return createFromQuick();
  const parsed = parseQuick(quickAddEl.elements.title.value);
  if (!parsed.title) return;
  openWizard({ ...parsed, parent: resolveParent(parsed) });
});

// Поиск родителя: при вводе выбирается лучшее совпадение, ↑↓ — сдвиг выбора
wizardForm.elements.search.addEventListener("input", () => {
  wizardParentId = findParents(wizardForm.elements.search.value)[0]?.id ?? null;
  openParentList();
});
wizardForm.elements.search.addEventListener("focus", openParentList);
wizardForm.elements.search.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    event.stopPropagation();
    chooseParent(wizardParentId ?? parentItems[0]?.id);
    return;
  }
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  event.preventDefault();
  const i = parentItems.findIndex((t) => t.id === wizardParentId);
  const next = parentItems[Math.min(parentItems.length - 1, Math.max(0, i + (event.key === "ArrowDown" ? 1 : -1)))];
  if (next) { wizardParentId = next.id; renderParents(); }
});

// Enter создаёт (в поле «когда сделано» Shift+Enter — новая строка)
wizardForm.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.shiftKey || event.target.closest(".wizard-nav")) return;
  if (event.target.type === "checkbox") return;
  event.preventDefault();
  createFromWizard();
});
wizardForm.addEventListener("submit", (event) => { event.preventDefault(); createFromWizard(); });
wizardForm.elements.milestone.addEventListener("change", syncMilestone);
wizardForm.querySelector('[data-nav="cancel"]').addEventListener("click", closeWizard);

// Esc и клик по затемнению закрывают карточку
wizardEl.addEventListener("click", (event) => { if (event.target === wizardEl) closeWizard(); });
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !wizardEl.hidden) closeWizard();
});

renderChips();


// Подсказки для #родитель: в полях с умным синтаксисом (input.dataset.hash) после «#» под полем
// появляется список задач по набранному; ↑↓ — выбрать, Enter/Tab — подставить, Esc — закрыть.
// input.hashExclude — необязательная функция: id задач, которые нельзя предлагать (своя ветка)
const hashPop = el("ul", "parent-list hash-pop");
hashPop.hidden = true;
document.body.append(hashPop);
let hashState = null;

// Слово «#…» прямо перед курсором: где начинается и что набрано (_ — пробел)
function hashToken(input) {
  const before = input.value.slice(0, input.selectionStart);
  const m = before.match(/(^|\s)#([^\s#]*)$/);
  return m ? { start: before.length - m[2].length - 1, query: m[2].replaceAll("_", " ") } : null;
}

function closeHashPop() {
  hashPop.hidden = true;
  hashState = null;
}

function renderHashPop(input) {
  const token = hashToken(input);
  if (!token) return closeHashPop();
  const exclude = input.hashExclude?.() ?? new Set();
  const items = findParents(token.query).filter((t) => !exclude.has(t.id)).slice(0, 8);
  if (!items.length) return closeHashPop();
  hashState = { input, token, items, index: 0 };
  hashPop.replaceChildren(...items.map((t, i) => {
    const li = el("li", i === 0 ? "selected" : "");
    li.append(el("span", "", t.title));
    if (t.path) li.append(el("span", "path", t.path));
    li.addEventListener("mousedown", (event) => { event.preventDefault(); pickHash(i); });
    return li;
  }));
  const box = input.getBoundingClientRect();
  hashPop.style.left = `${box.left}px`;
  hashPop.style.top = `${box.bottom + 4}px`;
  hashPop.style.width = `${Math.min(420, Math.max(260, box.width))}px`;
  hashPop.hidden = false;
}

// Подставить выбранную задачу вместо набранного «#…» (пробелы в названии — через _)
function pickHash(index) {
  const { input, token, items } = hashState;
  const tag = `#${items[index].title.replaceAll(" ", "_")} `;
  const after = input.value.slice(input.selectionStart).replace(/^\S*\s?/, "");
  input.value = input.value.slice(0, token.start) + tag + after;
  const caret = token.start + tag.length;
  input.setSelectionRange(caret, caret);
  closeHashPop();
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

document.addEventListener("input", (event) => {
  if (event.target.dataset?.hash !== undefined) renderHashPop(event.target);
});
document.addEventListener("focusout", (event) => {
  if (hashState && event.target === hashState.input) closeHashPop();
});
window.addEventListener("resize", closeHashPop);
// Клавиши ловятся раньше обработчиков самого поля, чтобы Enter выбрал задачу, а не сохранил
window.addEventListener("keydown", (event) => {
  if (!hashState || event.target !== hashState.input) return;
  const keys = { ArrowDown: 1, ArrowUp: -1 };
  if (event.key in keys) {
    hashState.index = (hashState.index + keys[event.key] + hashState.items.length) % hashState.items.length;
    [...hashPop.children].forEach((li, i) => li.classList.toggle("selected", i === hashState.index));
  } else if (event.key === "Enter" || event.key === "Tab") {
    pickHash(hashState.index);
  } else if (event.key === "Escape") {
    closeHashPop();
  } else return;
  event.preventDefault();
  event.stopImmediatePropagation();
}, true);


// Создать подзадачу из строки с умным синтаксисом (! *3 x5 @5.12 :: …) — для редактора и графа
async function createChildFromText(parentId, text) {
  const parsed = parseQuick(text);
  if (!parsed.title) return null;
  return api("/tasks", { method: "POST", body: {
    title: parsed.title, parent_id: parentId, done_criteria: parsed.criteria, priority: parsed.priority,
    story_points: parsed.points ?? 1, repeat_target: parsed.repeat, due_date: parsed.due,
  } });
}
