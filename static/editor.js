const editorEl = document.getElementById("editor");
const titleInput = document.getElementById("editor-title");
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
const VENDOR = "/static/vendor/toastui";

let editorTask = null;
let markdownEditor = null;
let filling = false;
let saveTimer = null;
let pendingSave = null;

// Подключить скрипт или стиль один раз; промис — когда загрузится
function loadAsset(url) {
  if (document.querySelector(`[data-asset="${url}"]`)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const isCss = url.endsWith(".css");
    const tag = document.createElement(isCss ? "link" : "script");
    if (isCss) { tag.rel = "stylesheet"; tag.href = url; } else { tag.src = url; }
    tag.dataset.asset = url;
    tag.onload = resolve;
    tag.onerror = () => reject(new Error(`не загрузилось: ${url}`));
    document.head.append(tag);
  });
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
    language: "ru-RU",
    usageStatistics: false,
    hideModeSwitch: true,
    placeholder: "Описание…",
    toolbarItems: [["heading", "bold", "italic", "strike"], ["task", "ul", "ol"], ["link", "code", "codeblock"]],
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
  setStatus("Сохранение…");
  try {
    const task = await api(`/tasks/${editorTask.id}`, { method: "PATCH", body: fields });
    editorTask = { ...editorTask, ...task };
    setStatus("Сохранено");
  } catch (err) {
    setStatus(`Ошибка: ${err.message}`);
  }
}

// Отложенное сохранение: правки копятся и уходят одним запросом
function scheduleSave(fields, delay = 0) {
  clearTimeout(saveTimer);
  pendingSave = { ...pendingSave, ...fields };
  setStatus("Изменено");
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
  repeatInput.disabled = task.children.length > 0;
  spPicker.set(task.story_points);
  apPicker.set(task.actual_points ?? null);
  apPicker.setDisabled(task.children.length > 0);
  document.getElementById("editor-ap").title = task.children.length ? "У родителя вес считается по детям" : "";
  setStatus("");
  editorEl.hidden = false;
  requestAnimationFrame(() => editorEl.classList.add("open"));

  try {
    const md = await ensureMarkdownEditor();
    filling = true;
    md.setMarkdown(task.description || "", false);
    filling = false;
  } catch (err) {
    setStatus(`Ошибка: ${err.message}`);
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

// Название: сохранить при выходе из поля или Enter; пустое — вернуть старое
titleInput.addEventListener("change", () => {
  const title = titleInput.value.trim();
  if (!title) { titleInput.value = editorTask.title; return; }
  scheduleSave({ title });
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

// Срок: дата или пусто
dueInput.addEventListener("change", () => scheduleSave({ due_date: dueInput.value || null }));

// Повторов: пусто — обычная задача, 2–100 — мультизадача
repeatInput.addEventListener("change", () => {
  const value = repeatInput.value.trim();
  if (value === "") return scheduleSave({ repeat_target: null });
  const number = Math.round(Number(value));
  if (number >= 2 && number <= 100) scheduleSave({ repeat_target: number });
  else setStatus("Повторов: от 2 до 100 или пусто");
});

// Закрытие: кнопка «←» и Esc
document.getElementById("editor-close").addEventListener("click", closeEditor);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && editorTask) closeEditor();
});

// Тема редактора следует за темой приложения
themeListeners.push((theme) => {
  const body = document.getElementById("editor-body");
  for (const node of [body, ...body.querySelectorAll(".toastui-editor-defaultUI")]) {
    node.classList.toggle("toastui-editor-dark", theme !== "light");
  }
});

