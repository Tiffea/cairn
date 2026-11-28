const editorEl = document.getElementById("editor");
const titleInput = document.getElementById("editor-title");
// # в названии — подсказки родителя (кроме своей ветки)
titleInput.dataset.hash = "";
titleInput.hashExclude = () => (editorTask ? subtreeIds(findTask(currentTrees, editorTask.id).task) : new Set());
const spPicker = createSegmented(document.getElementById("editor-sp"),
  SCALE.map((p) => ({ value: p, label: String(p) })), (value) => scheduleSave({ story_points: value }));
const apPicker = createSegmented(document.getElementById("editor-ap"),
  [{ value: null, label: "—" }, ...SCALE.map((p) => ({ value: p, label: String(p) }))],
  (value) => scheduleSave({ actual_points: value }));
const statusEl = document.getElementById("editor-status");
const criteriaInput = document.getElementById("editor-criteria");
const priorityInput = document.getElementById("editor-priority");
const repeatInput = document.getElementById("editor-repeat");
const dueInput = document.getElementById("editor-due");
const doneBtn = document.getElementById("editor-done");
const dueAdd = document.getElementById("editor-due-add");
const dueClear = document.getElementById("editor-due-clear");
const VENDOR = "/static/vendor/toastui";

let editorTask = null;
let markdownEditor = null;
let filling = false;
let saveTimer = null;
let pendingSave = null;

// Подключить скрипт или стиль один раз; промис — когда загрузится (повторный вызов ждёт ту же загрузку)
const assetLoads = new Map();
function loadAsset(url) {
  if (!assetLoads.has(url)) {
    assetLoads.set(url, new Promise((resolve, reject) => {
      const isCss = url.endsWith(".css");
      const tag = document.createElement(isCss ? "link" : "script");
      if (isCss) { tag.rel = "stylesheet"; tag.href = url; } else { tag.src = url; }
      tag.dataset.asset = url;
      tag.onload = resolve;
      tag.onerror = () => { assetLoads.delete(url); reject(new Error(t("не загрузилось: {url}", { url }))); };
      document.head.append(tag);
    }));
  }
  return assetLoads.get(url);
}

// Создать Toast UI при первом открытии редактора
async function ensureMarkdownEditor() {
  if (markdownEditor) return markdownEditor;
  await Promise.all([
    loadAsset(`${VENDOR}/toastui-editor.min.css`),
    loadAsset(`${VENDOR}/toastui-editor-dark.min.css`),
    loadAsset(`${VENDOR}/toastui-editor-all.min.js`),
  ]);
  await loadAsset(`${VENDOR}/ru-ru.js`);
  markdownEditor = new toastui.Editor({
    el: document.getElementById("editor-body"),
    initialEditType: "wysiwyg",
    previewStyle: "tab",
    height: "auto",
    minHeight: "300px",
    theme: document.documentElement.dataset.theme === "light" ? "light" : "dark",
    language: LANG === "en" ? "en-US" : "ru-RU",
    usageStatistics: false,
    hideModeSwitch: true,
    placeholder: t("Описание…"),
    toolbarItems: [["task", "ul", "ol"]],
  });
  markdownEditor.on("change", () => {
    if (!filling) scheduleSave({ description: markdownEditor.getMarkdown() }, 700);
  });
  return markdownEditor;
}

// Показать статус сохранения
function setStatus(text) {
  statusEl.textContent = text;
}

// Отправить изменения на сервер
async function save(fields) {
  setStatus(t("Сохранение…"));
  try {
    const task = await api(`/tasks/${editorTask.id}`, { method: "PATCH", body: fields });
    editorTask = { ...editorTask, ...task };
    setStatus(t("Сохранено"));
  } catch (err) {
    setStatus(t("Ошибка: {message}", { message: t(err.message) }));
  }
}

// Отложенное сохранение: правки копятся и уходят одним запросом
function scheduleSave(fields, delay = 0) {
  clearTimeout(saveTimer);
  pendingSave = { ...pendingSave, ...fields };
  setStatus(t("Изменено"));
  saveTimer = setTimeout(flushSave, delay);
}

// Сохранить отложенное прямо сейчас
async function flushSave() {
  clearTimeout(saveTimer);
  const fields = pendingSave;
  pendingSave = null;
  if (fields) await save(fields);
}

// Открыть редактор задачи
async function openEditor(task) {
  editorTask = task;
  recordVisit(task.id);
  titleInput.value = task.title;
  criteriaInput.value = task.done_criteria || "";
  fitCriteria();
  priorityInput.checked = Boolean(task.priority);
  repeatInput.value = task.repeat_target ?? "";
  dueInput.value = task.due_date ?? "";
  showDue(Boolean(task.due_date));
  repeatInput.disabled = task.children.length > 0;
  spPicker.set(task.story_points);
  apPicker.set(task.actual_points ?? null);
  apPicker.setDisabled(task.children.length > 0);
  document.getElementById("editor-ap").title = task.children.length ? t("У родителя вес считается по детям") : "";
  renderLocation();
  renderDone();
  renderRelated();
  closeMovePop();
  setStatus("");
  editorEl.hidden = false;
  requestAnimationFrame(() => editorEl.classList.add("open"));

  try {
    const md = await ensureMarkdownEditor();
    filling = true;
    md.setMarkdown(task.description || "", false);
    filling = false;
  } catch (err) {
    setStatus(t("Ошибка: {message}", { message: t(err.message) }));
  }
}

// Закрыть редактор: досохранить и обновить список
async function closeEditor() {
  if (!editorTask) return;
  await flushSave();
  editorTask = null;
  editorEl.classList.remove("open");
  editorEl.addEventListener("transitionend", () => { editorEl.hidden = true; }, { once: true });
  await loadTree();
}

// Название: сохранить при выходе из поля или Enter; пустое — вернуть старое.
// Понимает умный синтаксис: ! приоритет, *3 оценка, x5 повторов, @5.12 срок, :: когда сделано, #родитель, ^ milestone
// (по уходу из поля, а не по change: после подстановки из подсказки # браузер change не шлёт)
titleInput.addEventListener("blur", async () => {
  if (!editorTask) return;
  const text = titleInput.value.trim();
  if (!text) { titleInput.value = editorTask.title; return; }
  if (text === editorTask.title) return;
  await flushSave();
  setStatus(t("Сохранение…"));
  try {
    const notes = await applySmartRename(editorTask, text);
    await loadTree();
    const fresh = findTask(currentTrees, editorTask.id).task;
    editorTask = fresh;
    titleInput.value = fresh.title;
    criteriaInput.value = fresh.done_criteria || "";
    fitCriteria();
    priorityInput.checked = Boolean(fresh.priority);
    spPicker.set(fresh.story_points);
    repeatInput.value = fresh.repeat_target ?? "";
    dueInput.value = fresh.due_date ?? "";
    showDue(Boolean(fresh.due_date));
    renderLocation();
    setStatus(notes.length ? t("Сохранено: {notes}", { notes: notes.join(", ") }) : t("Сохранено"));
  } catch (err) {
    setStatus(t("Ошибка: {message}", { message: t(err.message) }));
  }
});
titleInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") titleInput.blur();
});

// «Когда считается сделанной»: поле растёт по тексту, сохраняется через паузу; пустое — null
function fitCriteria() {
  criteriaInput.style.height = "auto";
  criteriaInput.style.height = `${criteriaInput.scrollHeight}px`;
}
criteriaInput.addEventListener("input", () => {
  fitCriteria();
  scheduleSave({ done_criteria: criteriaInput.value.trim() || null }, 700);
});

// Приоритет: сохранить сразу
priorityInput.addEventListener("change", () => scheduleSave({ priority: priorityInput.checked }));

// Статус: «○ Отметить выполненной» / «✓ Выполнена» — закрыть (и выйти из редактора) или открыть снова
function renderDone() {
  const done = editorTask.status === "done";
  doneBtn.classList.toggle("is-done", done);
  doneBtn.textContent = done ? t("✓ Выполнена") : t("○ Отметить выполненной");
  doneBtn.title = done ? t("Открыть снова") : t("Закрыть задачу");
}
doneBtn.addEventListener("click", async () => {
  await flushSave();
  await toggleDone(editorTask);
  const found = findTask(currentTrees, editorTask.id);
  if (!found) return;
  editorTask = found.task;
  // Закрыл задачу — редактор закрывается, возвращаемся к прежнему виду; открыл снова — остаёмся
  if (editorTask.status === "done") {
    const id = editorTask.id;
    await closeEditor();
    return fadeOutTask(id);
  }
  renderDone();
  setStatus(t("Открыта снова"));
});

// Срок: пока его нет — кнопка «+ срок» (пустое поле даты Safari рисует сегодняшним числом, это путает);
// с датой — поле и ✕, чтобы убрать
function showDue(has) {
  dueAdd.hidden = has;
  dueInput.hidden = !has;
  dueClear.hidden = !has;
}
dueAdd.addEventListener("click", () => {
  showDue(true);
  dueInput.focus();
  try { dueInput.showPicker(); } catch {}
});
dueInput.addEventListener("change", () => scheduleSave({ due_date: dueInput.value || null }));
dueInput.addEventListener("blur", () => { if (!dueInput.value) showDue(false); });
dueClear.addEventListener("click", () => {
  dueInput.value = "";
  showDue(false);
  scheduleSave({ due_date: null });
});

// Повторов: пусто — обычная задача, 2–100 — мультизадача
repeatInput.addEventListener("change", () => {
  const value = repeatInput.value.trim();
  if (value === "") return scheduleSave({ repeat_target: null });
  const number = Math.round(Number(value));
  if (number >= 2 && number <= 100) scheduleSave({ repeat_target: number });
  else setStatus(t("Повторов: от 2 до 100 или пусто"));
});

// Закрытие: кнопка «←» и Esc
document.getElementById("editor-close").addEventListener("click", closeEditor);
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || !editorTask) return;
  if (!movePopEl.hidden) closeMovePop(); else closeEditor();
});

// Связанные задачи внизу: «Выше» — родитель, «Ниже» — подзадачи; клик открывает её в редакторе
const relatedEl = document.getElementById("editor-related");

function renderRelated() {
  const found = findTask(currentTrees, editorTask.id);
  if (!found) return relatedEl.replaceChildren();
  const path = findPath(currentTrees, editorTask.id) || [];
  const parent = path.length > 1 ? path[path.length - 2] : null;
  const item = (task, depthClass) => {
    const row = el("button", `related-item ${depthClass}${task.status === "done" ? " done" : ""}`);
    row.append(el("span", "related-dot"), el("span", "related-title", task.title));
    if (task.due_date) row.append(renderDue(task));
    if (task.children.length) row.append(el("span", "related-meta", formatPercent(task.percent)));
    // Открыть — двойным кликом (одиночный ничего не делает); правый клик — «Показать на графе»
    row.addEventListener("dblclick", async () => {
      await flushSave();
      openEditor(findTask(currentTrees, task.id).task);
    });
    row.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      openRelatedMenu(task, event.clientX, event.clientY);
    });
    return row;
  };
  const parts = [];
  if (parent) parts.push(el("div", "related-label", t("Выше")), item(parent, "up"));
  parts.push(el("div", "related-label", found.task.children.length ? t("Ниже · {n}", { n: found.task.children.length }) : t("Ниже")),
             ...found.task.children.map((child) => item(child, "down")), relatedAddRow());
  relatedEl.replaceChildren(el("div", "related-heading", t("Связанные")), ...parts);
}

// Меню связанной задачи: «Показать на графе» — закрыть редактор и подлететь к узлу; «Открыть»
const relatedMenu = el("div", "task-menu related-menu");
relatedMenu.hidden = true;
document.body.append(relatedMenu);

function openRelatedMenu(task, x, y) {
  const show = el("button", "chip-btn", t("◉ Показать на графе"));
  show.addEventListener("click", async () => {
    relatedMenu.hidden = true;
    await closeEditor();
    focusOnGraph(task.id);
  });
  const open = el("button", "chip-btn", t("Открыть"));
  open.addEventListener("click", async () => {
    relatedMenu.hidden = true;
    await flushSave();
    openEditor(findTask(currentTrees, task.id).task);
  });
  const box = el("div", "task-menu-actions");
  box.append(show, open);
  relatedMenu.replaceChildren(el("div", "task-menu-title", task.title), box);
  relatedMenu.hidden = false;
  const { width, height } = relatedMenu.getBoundingClientRect();
  relatedMenu.style.left = `${Math.max(8, Math.min(x, innerWidth - width - 8))}px`;
  relatedMenu.style.top = `${Math.max(8, Math.min(y, innerHeight - height - 8))}px`;
}
document.addEventListener("pointerdown", (event) => {
  if (!relatedMenu.hidden && !relatedMenu.contains(event.target)) relatedMenu.hidden = true;
}, true);
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !relatedMenu.hidden) { relatedMenu.hidden = true; event.stopImmediatePropagation(); }
}, true);

// Строка «+ Новая подзадача» под «Ниже»: Enter — создать, курсор остаётся для следующей
function relatedAddRow() {
  const form = el("form", "sub-input persistent related-add");
  const input = el("input");
  input.placeholder = t("Новая подзадача — Enter · ! *3 x5 @5.12 :: …");
  input.autocomplete = "off";
  form.append(el("span", "sub-plus", "+"), input);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const text = input.value;
    if (!text.trim()) return;
    try {
      await flushSave();
      await createChildFromText(editorTask.id, text);
      await loadTree();
      editorTask = findTask(currentTrees, editorTask.id).task;
      renderRelated();
      relatedEl.querySelector(".related-add input")?.focus();
      setStatus(t("Подзадача добавлена"));
    } catch (err) {
      setStatus(t("Ошибка: {message}", { message: t(err.message) }));
    }
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && input.value) { event.stopPropagation(); input.value = ""; }
  });
  return form;
}

// «Где»: путь к задаче; клик — поиск нового родителя, выбор — перенос со всей веткой
const moveBtn = document.getElementById("editor-move");
const movePopEl = document.getElementById("move-pop");
const moveSearch = document.getElementById("move-search");
const moveListEl = document.getElementById("move-list");
let moveItems = [];

function renderLocation() {
  const path = findPath(currentTrees, editorTask.id) || [];
  const parents = path.slice(0, -1).map((t) => t.title);
  moveBtn.textContent = parents.length ? parents.join(" › ") : t("Верхний уровень (milestone)");
}

function closeMovePop() {
  movePopEl.hidden = true;
}

function renderMoveList() {
  const own = subtreeIds(findTask(currentTrees, editorTask.id).task);
  moveItems = findParents(moveSearch.value).filter((t) => !own.has(t.id) && t.id !== editorTask.parent_id);
  const root = editorTask.parent_id !== null ? [{ id: null, title: t("Верхний уровень — сделать milestone"), path: "" }] : [];
  moveItems = [...moveItems.slice(0, 30), ...root];
  moveListEl.replaceChildren(...moveItems.map((t, i) => {
    const li = el("li", i === 0 ? "selected" : "");
    li.append(el("span", "", t.title));
    if (t.path) li.append(el("span", "path", t.path));
    li.addEventListener("mousedown", (event) => { event.preventDefault(); moveTo(t.id); });
    return li;
  }));
  if (!moveItems.length) moveListEl.append(el("li", "path", t("Ничего не найдено")));
}

async function moveTo(parentId) {
  closeMovePop();
  try {
    await api(`/tasks/${editorTask.id}/move`, { method: "POST", body: { parent_id: parentId } });
    await loadTree();
    editorTask = findTask(currentTrees, editorTask.id).task;
    renderLocation();
    renderRelated();
    setStatus(t("Перенесено"));
  } catch (err) {
    setStatus(t("Ошибка: {message}", { message: t(err.message) }));
  }
}

moveBtn.addEventListener("click", () => {
  movePopEl.hidden = !movePopEl.hidden;
  if (movePopEl.hidden) return;
  moveSearch.value = "";
  renderMoveList();
  moveSearch.focus();
});
moveSearch.addEventListener("input", renderMoveList);
moveSearch.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && moveItems.length) { event.preventDefault(); moveTo(moveItems[0].id); }
});
moveSearch.addEventListener("blur", () => setTimeout(closeMovePop, 150));

// Тема редактора следует за темой приложения
themeListeners.push((theme) => {
  const body = document.getElementById("editor-body");
  for (const node of [body, ...body.querySelectorAll(".toastui-editor-defaultUI")]) {
    node.classList.toggle("toastui-editor-dark", theme !== "light");
  }
});

