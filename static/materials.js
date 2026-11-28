// Материалы: дерево папок, ссылок и файлов выбранного milestone. Клик открывает сразу: ссылку — в новой
// вкладке, картинку — крупно поверх страницы, файл — в браузере. Файлы можно перетащить на папку
const materialsEl = document.getElementById("materials");
const materialsTabsEl = document.getElementById("materials-milestones");
const materialsSearch = document.getElementById("materials-search");
let materialsMilestoneId = null;
let materialItems = [];
const materialsCollapsed = new Set(loadSet("materialsCollapsed"));

const isImage = (item) => item.kind === "file" && (item.mime || "").startsWith("image/");
const fileUrl = (item) => `/api/materials/${item.id}/file`;

function formatSize(bytes) {
  if (bytes == null) return "";
  if (bytes < 1024) return t("{n} Б", { n: bytes });
  if (bytes < 1024 * 1024) return t("{n} КБ", { n: Math.round(bytes / 1024) });
  return t("{n} МБ", { n: (bytes / 1024 / 1024).toFixed(1) });
}

function linkHost(url) {
  try { return new URL(url).host.replace(/^www\./, ""); } catch { return url; }
}

// Показать материалы: milestone из адреса, иначе последний, иначе первый
async function showMaterials(id) {
  const ids = currentTrees.map((t) => t.id);
  let saved = null;
  try { saved = Number(localStorage.getItem("materialsMilestone")) || null; } catch {}
  materialsMilestoneId = ids.includes(id) ? id : ids.includes(saved) ? saved : ids[0] ?? null;
  try { localStorage.setItem("materialsMilestone", materialsMilestoneId); } catch {}
  renderMaterialsTabs();
  await loadMaterials();
}

function renderMaterialsTabs() {
  materialsTabsEl.replaceChildren(...currentTrees.map((tree) => {
    const tab = el("a", tree.id === materialsMilestoneId ? "board-tab on" : "board-tab", tree.title);
    tab.href = `#/materials/${tree.id}`;
    return tab;
  }));
}

async function loadMaterials() {
  if (materialsMilestoneId === null) {
    materialsEl.replaceChildren(el("p", "empty", t("Сначала создай milestone")));
    return;
  }
  materialItems = await api(`/milestones/${materialsMilestoneId}/materials`);
  renderMaterials();
}

// Выполнить запрос и перечитать; ошибку показать
async function materialsAct(action) {
  try { await action(); } catch (err) { notify(err.message); }
  await loadMaterials();
}

// --- Дерево ---
function childrenOf(parentId) {
  return materialItems.filter((i) => i.parent_id === parentId)
    .sort((a, b) => (a.kind === "folder" ? 0 : 1) - (b.kind === "folder" ? 0 : 1) || a.position - b.position || a.id - b.id);
}

// Поиск: подходят название, заметка, теги, адрес; показываются найденные и папки на пути к ним
function searchKeep() {
  const q = materialsSearch.value.trim().toLowerCase();
  if (!q) return null;
  const keep = new Set();
  const byId = new Map(materialItems.map((i) => [i.id, i]));
  for (const item of materialItems) {
    const text = `${item.title} ${item.note ?? ""} ${item.tags ?? ""} ${item.url ?? ""}`.toLowerCase();
    if (!text.includes(q)) continue;
    for (let cur = item; cur; cur = byId.get(cur.parent_id)) keep.add(cur.id);
  }
  return keep;
}

function renderMaterials() {
  const keep = searchKeep();
  const root = el("div", "mat-root");
  root.append(...childrenOf(null).filter((i) => !keep || keep.has(i.id)).map((i) => renderMaterial(i, keep)));
  if (!keep) root.append(renderAddRow(null));
  if (keep && !keep.size) root.append(el("p", "empty", t("Ничего не найдено")));
  if (!keep && !materialItems.length) {
    root.prepend(el("p", "mat-hint", t("Пока пусто. Добавь папку или ссылку ниже — или перетащи сюда файлы.")));
  }
  makeDropTarget(root, null);
  materialsEl.replaceChildren(root);
  refocusMaterialRow();
}

function renderMaterial(item, keep) {
  const node = el("div", `mat-node mat-${item.kind}`);
  node.dataset.id = item.id;
  const row = el("div", "mat-row");
  const folder = item.kind === "folder";
  const collapsed = folder && !keep && materialsCollapsed.has(item.id);
  if (collapsed) node.classList.add("collapsed");

  // Значок: стрелка папки, миниатюра картинки, 🔗 или 📄
  const arrow = el("span", "mat-arrow", folder ? "▾" : "");
  let icon;
  if (isImage(item)) {
    icon = el("img", "mat-thumb");
    icon.src = fileUrl(item);
    icon.loading = "lazy";
    icon.alt = "";
  } else {
    icon = el("span", "mat-icon", folder ? "📁" : item.kind === "link" ? "🔗" : "📄");
  }
  const text = el("div", "mat-text");
  const title = el("span", "mat-title", item.title);
  const meta = el("span", "mat-meta",
    item.kind === "link" && item.title !== item.url ? linkHost(item.url)
      : item.kind === "file" ? formatSize(item.size)
      : folder ? `${materialItems.filter((i) => i.parent_id === item.id).length}` : "");
  const head = el("div", "mat-head");
  head.append(title, meta);
  if (item.tags) {
    for (const tag of item.tags.split(",").map((t) => t.trim()).filter(Boolean)) head.append(el("span", "mat-tag", `#${tag}`));
  }
  text.append(head);
  if (item.note) text.append(el("div", "mat-note", item.note));
  row.append(arrow, icon, text);

  row.addEventListener("click", () => openMaterial(item, node));
  row.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    openMaterialMenu(item, event.clientX, event.clientY);
  });
  // На телефоне меню — долгим нажатием
  let pressTimer = null;
  row.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "touch") return;
    pressTimer = setTimeout(() => { row.dataset.menu = "1"; openMaterialMenu(item, event.clientX, event.clientY); }, 550);
  });
  ["pointerup", "pointercancel", "pointermove"].forEach((t) => row.addEventListener(t, () => clearTimeout(pressTimer)));
  node.append(row);

  if (folder) {
    makeDropTarget(row, item.id);
    // «+» при наведении — показать строку добавления в этой папке (в пустой она видна всегда)
    const plus = el("button", "mat-plus", "+");
    plus.title = t("Добавить в папку");
    plus.addEventListener("click", (event) => {
      event.stopPropagation();
      node.classList.remove("collapsed");
      node.classList.add("adding");
      node.querySelector(":scope > .mat-children > .mat-add input.mat-add-input")?.focus();
    });
    row.append(plus);
    if (!materialItems.some((i) => i.parent_id === item.id)) node.classList.add("is-empty");
    // в папке только что добавляли — строка остаётся открытой для следующего
    if (refocusMaterialParent === item.id) node.classList.add("adding");
    const children = el("div", "mat-children");
    children.append(...childrenOf(item.id).filter((i) => !keep || keep.has(i.id)).map((i) => renderMaterial(i, keep)));
    if (!keep) children.append(renderAddRow(item.id));
    node.append(children);
  }
  return node;
}

// Клик: папка — свернуть/развернуть, ссылка — новая вкладка, картинка — крупно, файл — в браузере
function openMaterial(item, node) {
  const row = node.querySelector(".mat-row");
  if (row.dataset.menu) { delete row.dataset.menu; return; }
  if (item.kind === "folder") {
    node.classList.toggle("collapsed");
    if (node.classList.contains("collapsed")) materialsCollapsed.add(item.id); else materialsCollapsed.delete(item.id);
    saveSet("materialsCollapsed", materialsCollapsed);
  } else if (item.kind === "link") {
    window.open(item.url, "_blank", "noopener");
  } else if (isImage(item)) {
    showLightbox(item);
  } else {
    window.open(fileUrl(item), "_blank", "noopener");
  }
}

// Картинка крупно поверх страницы; клик или Esc — закрыть
function showLightbox(item) {
  const back = el("div", "lightbox");
  const img = el("img");
  img.src = fileUrl(item);
  img.alt = item.title;
  const caption = el("div", "lightbox-caption", item.title);
  back.append(img, caption);
  const close = () => { back.remove(); window.removeEventListener("keydown", onKey, true); };
  const onKey = (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    close();
  };
  back.addEventListener("click", close);
  window.addEventListener("keydown", onKey, true);
  document.body.append(back);
}

// --- Быстрое добавление, как в списке: постоянная строка внизу папки ---
// Адрес → ссылка (дальше — название), иначе — папка; #тег — тег, «:: текст» — заметка.
// ⌘V с картинкой/файлом — загрузить в эту папку. После Enter курсор остаётся в строке
let refocusMaterialParent;

function parseMaterial(text) {
  let note = null;
  const cut = text.indexOf("::");
  if (cut >= 0) {
    note = text.slice(cut + 2).trim() || null;
    text = text.slice(0, cut);
  }
  const words = text.trim().split(/\s+/).filter(Boolean);
  const tags = words.filter((w) => w.startsWith("#") && w.length > 1).map((w) => w.slice(1));
  const rest = words.filter((w) => !(w.startsWith("#") && w.length > 1));
  const first = rest[0] ?? "";
  // Ссылка: http(s)://… или «домен.зона/…» без пробелов
  const isUrl = /^[a-z][a-z0-9+.-]*:\/\//i.test(first) || /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(first);
  if (isUrl) {
    const url = /^[a-z][a-z0-9+.-]*:\/\//i.test(first) ? first : `https://${first}`;
    return { kind: "link", url, title: rest.slice(1).join(" ") || null, note, tags: tags.join(", ") || null };
  }
  return { kind: "folder", title: rest.join(" "), note, tags: tags.join(", ") || null };
}

function renderAddRow(parentId) {
  const row = el("form", "mat-add");
  row.dataset.parent = parentId ?? "root";
  const input = el("input", "mat-add-input");
  // Полная подсказка — только в корне; в папках — коротко
  const folder = parentId !== null ? materialItems.find((i) => i.id === parentId) : null;
  input.placeholder = folder ? t("Добавить в «{title}» — ссылка или папка", { title: folder.title })
    : t("Ссылка или название папки — Enter · #тег · :: заметка · ⌘V — файл");
  input.autocomplete = "off";
  const chips = el("div", "mat-add-chips");
  const fileBtn = el("label", "mat-add-btn", t("+ файл"));
  const fileInput = el("input");
  fileInput.type = "file";
  fileInput.multiple = true;
  fileInput.hidden = true;
  fileBtn.append(fileInput);
  fileInput.addEventListener("change", () => { refocusMaterialParent = parentId; uploadFiles([...fileInput.files], parentId); });

  // Что распознано — под строкой
  input.addEventListener("input", () => {
    const text = input.value.trim();
    if (!text) return chips.replaceChildren();
    const parsed = parseMaterial(text);
    const parts = [parsed.kind === "link" ? t("🔗 ссылка {host}", { host: linkHost(parsed.url) }) + (parsed.title ? ` — «${parsed.title}»` : "")
                                          : t("📁 папка «{title}»", { title: parsed.title })];
    if (parsed.tags) parts.push(parsed.tags.split(", ").map((t) => `#${t}`).join(" "));
    if (parsed.note) parts.push(t("заметка: {note}", { note: parsed.note }));
    chips.replaceChildren(...parts.map((t) => el("span", "chip", t)));
  });
  row.addEventListener("submit", async (event) => {
    event.preventDefault();
    const parsed = parseMaterial(input.value);
    if (parsed.kind === "folder" && !parsed.title) return;
    refocusMaterialParent = parentId;
    if (parentId !== null) materialsCollapsed.delete(parentId);
    await materialsAct(() => api(`/milestones/${materialsMilestoneId}/materials`, {
      method: "POST", body: { ...parsed, parent_id: parentId } }));
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape") { event.stopPropagation(); input.value = ""; chips.replaceChildren(); input.blur(); }
  });
  // Вставка картинки или файла из буфера обмена
  input.addEventListener("paste", (event) => {
    const files = [...(event.clipboardData?.files ?? [])];
    if (!files.length) return;
    event.preventDefault();
    refocusMaterialParent = parentId;
    uploadFiles(files.map((f, i) => (f.name && f.name !== "image.png" ? f
      : new File([f], `вставка-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-")}${i ? `-${i}` : ""}.${(f.type.split("/")[1] || "png")}`, { type: f.type }))), parentId);
  });
  const line = el("div", "mat-add-line");
  line.append(el("span", "sub-plus", "+"), input, fileBtn);
  row.append(line, chips);
  return row;
}

// После перерисовки вернуть курсор в ту строку, где добавляли
function refocusMaterialRow() {
  if (refocusMaterialParent === undefined) return;
  const key = refocusMaterialParent ?? "root";
  refocusMaterialParent = undefined;
  materialsEl.querySelector(`.mat-add[data-parent="${key}"] input.mat-add-input`)?.focus();
}

async function uploadFiles(files, parentId) {
  if (!files.length) return;
  const form = new FormData();
  files.forEach((file) => form.append("files", file));
  if (parentId !== null) form.append("parent_id", parentId);
  if (parentId !== null) materialsCollapsed.delete(parentId);
  await materialsAct(async () => {
    const resp = await fetch(`/api/milestones/${materialsMilestoneId}/materials/upload`, { method: "POST", body: form });
    if (!resp.ok) throw new Error((await resp.json().catch(() => ({}))).error ?? t("Ошибка {status}", { status: resp.status }));
  });
}

// Перетаскивание файлов с компьютера: на папку — в неё, на пустое место — в корень
function makeDropTarget(element, parentId) {
  element.addEventListener("dragover", (event) => {
    if (!event.dataTransfer?.types.includes("Files")) return;
    event.preventDefault();
    event.stopPropagation();
    element.classList.add("drop-here");
  });
  element.addEventListener("dragleave", () => element.classList.remove("drop-here"));
  element.addEventListener("drop", (event) => {
    if (!event.dataTransfer?.files.length) return;
    event.preventDefault();
    event.stopPropagation();
    element.classList.remove("drop-here");
    uploadFiles([...event.dataTransfer.files], parentId);
  });
}

// --- Меню правого клика: название, адрес, заметка, теги, перенести, открыть / скачать, удалить ---
const materialMenu = el("div", "task-menu mat-menu");
materialMenu.hidden = true;
document.body.append(materialMenu);

function closeMaterialMenu() { materialMenu.hidden = true; }

function openMaterialMenu(item, x, y) {
  const save = (body) => materialsAct(() => api(`/materials/${item.id}`, { method: "PATCH", body }));
  const rows = [el("div", "task-menu-title", item.title)];
  const line = (label, field) => {
    const row = el("div", "task-menu-row");
    row.append(el("span", "task-menu-label", label), field);
    rows.push(row);
  };
  const field = (key, placeholder, multiline = false) => {
    const input = el(multiline ? "textarea" : "input", "col-input mat-field");
    if (multiline) input.rows = 2;
    input.placeholder = placeholder;
    input.value = item[key] ?? "";
    let saved = false;
    const commit = () => {
      if (saved) return;
      if (key === "title" && !input.value.trim()) { input.value = item.title; return; }
      if (input.value.trim() !== (item[key] ?? "")) { saved = true; save({ [key]: input.value }); }
    };
    input.addEventListener("change", commit);
    // Enter — сохранить и закрыть меню (в заметке новая строка — Shift+Enter)
    input.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
      event.preventDefault();
      commit();
      closeMaterialMenu();
    });
    return input;
  };
  line(t("Название"), field("title", ""));
  if (item.kind === "link") line(t("Адрес"), field("url", "https://…"));
  line(t("Заметка"), field("note", t("что это и зачем"), true));
  line(t("Теги"), field("tags", t("через запятую: cka, видео")));

  // Перенести: в корень или в любую папку, кроме себя и своих вложенных
  const inside = new Set([item.id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const i of materialItems) if (i.parent_id !== null && inside.has(i.parent_id) && !inside.has(i.id)) { inside.add(i.id); grew = true; }
  }
  const move = el("select", "col-input mat-field");
  move.append(new Option(t("— корень —"), ""));
  for (const f of materialItems.filter((i) => i.kind === "folder" && !inside.has(i.id))) move.append(new Option(`📁 ${f.title}`, f.id));
  move.value = item.parent_id ?? "";
  move.addEventListener("change", () => save({ parent_id: move.value === "" ? null : Number(move.value) }));
  line(t("Папка"), move);

  const actions = el("div", "task-menu-due");
  if (item.kind === "file") {
    const download = el("a", "chip-btn", t("Скачать"));
    download.href = `${fileUrl(item)}?download=1`;
    actions.append(download);
  }
  const remove = el("button", "chip-btn mat-delete", t("Удалить"));
  remove.addEventListener("click", async () => {
    closeMaterialMenu();
    const count = item.kind === "folder" ? materialItems.filter((i) => inside.has(i.id)).length - 1 : 0;
    const yes = await confirmDialog({
      title: t("Удалить «{title}»?", { title: item.title }),
      text: count ? t("Вместе с ней удалится всё внутри: {n}.", { n: count }) : item.kind === "file" ? t("Файл сотрётся с сервера.") : "",
      ok: t("Удалить"), danger: true,
    });
    if (yes) materialsAct(() => api(`/materials/${item.id}`, { method: "DELETE" }));
  });
  actions.append(remove);
  rows.push(actions);

  materialMenu.replaceChildren(...rows);
  materialMenu.hidden = false;
  const { width, height } = materialMenu.getBoundingClientRect();
  materialMenu.style.left = `${Math.max(8, Math.min(x, innerWidth - width - 8))}px`;
  materialMenu.style.top = `${Math.max(8, Math.min(y, innerHeight - height - 8))}px`;
}

document.addEventListener("pointerdown", (event) => {
  if (!materialMenu.hidden && !materialMenu.contains(event.target) && !event.target.closest(".dialog-backdrop")) {
    // поле могло измениться — дать change сработать до закрытия
    document.activeElement?.blur?.();
    closeMaterialMenu();
  }
}, true);
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !materialMenu.hidden) { closeMaterialMenu(); event.stopImmediatePropagation(); }
}, true);

materialsSearch.addEventListener("input", renderMaterials);
materialsSearch.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && materialsSearch.value) { event.stopPropagation(); materialsSearch.value = ""; renderMaterials(); }
});

// Дерево задач загрузилось или поменялось — обновить переключатель (и выбрать milestone при первом открытии)
treeListeners.push(() => {
  if (document.body.dataset.view !== "materials") return;
  if (!currentTrees.some((t) => t.id === materialsMilestoneId)) {
    const m = location.hash.match(/^#\/materials\/(\d+)$/);
    showMaterials(m ? Number(m[1]) : null);
    return;
  }
  renderMaterialsTabs();
});
