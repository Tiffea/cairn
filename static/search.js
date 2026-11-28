const searchEl = document.getElementById("search");
const searchInput = document.getElementById("search-input");
const searchResultsEl = document.getElementById("search-results");
const searchToggles = { priority: false, unestimated: false };
let searchHits = [];
let searchActive = 0;

const statusPicker = createSegmented(document.getElementById("search-status"),
  [{ value: "all", label: t("Все") }, { value: "open", label: t("Открытые") }, { value: "done", label: t("Закрытые") }],
  () => runSearch());

// Все задачи плоским списком: сама задача, путь, глубина
function allTasks(trees) {
  const result = [];
  const walk = (task, path, depth) => {
    result.push({ task, path: path.join(" › "), depth });
    task.children.forEach((child) => walk(child, [...path, task.title], depth + 1));
  };
  trees.forEach((tree) => walk(tree, [], 0));
  return result;
}

// id задачи и всех её потомков
function subtreeIds(task) {
  const ids = new Set();
  const walk = (t) => { ids.add(t.id); t.children.forEach(walk); };
  walk(task);
  return ids;
}

// Разобрать запрос тем же синтаксисом, что строка ввода: ! #ветка *5 ^ и слова для поиска по тексту
function parseSearch(text) {
  const query = { words: [], priority: false, milestones: false, points: null, branch: null };
  for (const word of text.toLowerCase().split(/\s+/).filter(Boolean)) {
    const points = word.match(/^\*(\d+)$/);
    if (word === "!") query.priority = true;
    else if (word === "^") query.milestones = true;
    else if (points) query.points = Number(points[1]);
    else if (word.startsWith("#") && word.length > 1) query.branch = word.slice(1).replaceAll("_", " ");
    else query.words.push(word);
  }
  return query;
}

// Найти задачи по запросу и фильтрам; сначала совпадения в названии, открытые, ближе к корню
function findTasks() {
  const query = parseSearch(searchInput.value);
  const status = statusPicker.get();
  let inBranch = null;
  if (query.branch) {
    const root = findParents(query.branch)[0];
    inBranch = root ? subtreeIds(findTask(currentTrees, root.id).task) : new Set();
  }
  const hits = allTasks(currentTrees).filter(({ task, depth }) => {
    const text = `${task.title} ${task.done_criteria ?? ""} ${task.description ?? ""}`.toLowerCase();
    if (!query.words.every((w) => text.includes(w))) return false;
    if (status !== "all" && task.status !== status) return false;
    if ((query.priority || searchToggles.priority) && !task.priority) return false;
    if (searchToggles.unestimated && (task.children.length || task.story_points !== 0)) return false;
    if (query.points !== null && task.story_points !== query.points) return false;
    if (query.milestones && depth !== 0) return false;
    if (inBranch && !inBranch.has(task.id)) return false;
    return true;
  });
  const inTitle = (t) => query.words.every((w) => t.title.toLowerCase().includes(w)) ? 0 : 1;
  return hits.sort((a, b) => inTitle(a.task) - inTitle(b.task)
    || (a.task.status === "done") - (b.task.status === "done") || a.depth - b.depth).slice(0, 60);
}

// Цвет точки: закрыта / приоритет / milestone / обычная
function hitColor({ task, depth }) {
  if (task.status === "done") return cssVar("--done");
  if (task.priority) return cssVar("--priority");
  return cssVar(depth === 0 ? "--stone" : "--node");
}

// Нарисовать результаты; активный — подсвечен
function runSearch() {
  searchHits = findTasks();
  searchActive = Math.min(searchActive, Math.max(0, searchHits.length - 1));
  searchResultsEl.replaceChildren(...searchHits.map((hit, i) => {
    const li = el("li", i === searchActive ? "active" : "");
    const dot = el("span", "dot");
    dot.style.background = hitColor(hit);
    const name = el("span");
    name.append(el("span", hit.task.status === "done" ? "done-title" : "", hit.task.title));
    if (hit.path) name.append(el("span", "path", hit.path));
    li.append(dot, name, el("span", "meta", `${hit.task.weight} SP`), el("span", "meta", formatPercent(hit.task.percent)));
    li.addEventListener("mousemove", () => { if (searchActive !== i) { searchActive = i; runSearch(); } });
    li.addEventListener("click", () => openHit(hit, false));
    return li;
  }));
  if (!searchHits.length) searchResultsEl.append(el("li", "path", t("Ничего не найдено")));
  searchResultsEl.querySelector(".active")?.scrollIntoView({ block: "nearest" });
}

// Открыть найденное: показать отдельно в списке или сразу редактор
function openHit(hit, editor) {
  closeSearch();
  if (editor) openEditor(hit.task);
  else location.hash = `#/list/${hit.task.id}`;
}

// Открыть и закрыть поиск
function openSearch() {
  searchEl.hidden = false;
  searchInput.select();
  searchInput.focus();
  runSearch();
}
function closeSearch() {
  searchEl.hidden = true;
}

// Переключатели фильтров «Приоритет» и «Без оценки»
document.querySelectorAll(".filter-toggle").forEach((button) => {
  button.addEventListener("click", () => {
    searchToggles[button.dataset.filter] = !searchToggles[button.dataset.filter];
    button.classList.toggle("on", searchToggles[button.dataset.filter]);
    searchInput.focus();
    runSearch();
  });
});

// Ввод запроса и клавиши в поле: ↑↓, Enter, Shift+Enter
searchInput.addEventListener("input", () => { searchActive = 0; runSearch(); });
searchInput.addEventListener("keydown", (event) => {
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    searchActive = Math.min(searchHits.length - 1, Math.max(0, searchActive + (event.key === "ArrowDown" ? 1 : -1)));
    runSearch();
  } else if (event.key === "Enter" && searchHits[searchActive]) {
    event.preventDefault();
    openHit(searchHits[searchActive], event.shiftKey);
  }
});

// Открыть: кнопка ⌕, клавиша «/» вне полей ввода (по физической клавише — работает и в русской раскладке), ⌘K откуда угодно; закрыть: Esc, клик по затемнению
document.getElementById("search-open").addEventListener("click", openSearch);
document.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.code === "KeyK") { event.preventDefault(); openSearch(); return; }
  if (event.code === "Slash" && !event.shiftKey && !event.metaKey && !isTyping(event) && searchEl.hidden) {
    event.preventDefault();
    openSearch();
    return;
  }
  if (event.key === "Escape" && !searchEl.hidden) closeSearch();
});
searchEl.addEventListener("click", (event) => { if (event.target === searchEl) closeSearch(); });

statusPicker.set("all");
