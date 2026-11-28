// Вкладка «Активность»: как в GitHub — квадрат на каждый день, чем больше задач закрыто, тем зеленее.
// Считается в браузере по done_at закрытых задач (milestones не считаются); день — по местному времени.
// Задача, открытая снова, из истории пропадает (у неё больше нет done_at)
const activityEl = document.getElementById("activity");
const DAY_MS = 86400000;
let activityRange = 28;        // 28 дней или 364 (год)
let activityEnd = null;        // последний день показанного периода (по умолчанию — неделя с сегодняшним днём)
let activityDay = null;        // выбранный день: список его задач под сеткой

// Ключ дня «ГГГГ-ММ-ДД» по местному времени
function dayKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function startOfDay(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}
function addDays(date, days) {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

// Закрытые задачи по дням: { "2026-11-29": [{ task, path }] }
function closedByDay(trees) {
  const days = new Map();
  const walk = (task, path, depth) => {
    if (depth > 0 && task.status === "done" && task.done_at) {
      const key = dayKey(new Date(task.done_at.replace(" ", "T") + "Z"));
      if (!days.has(key)) days.set(key, []);
      days.get(key).push({ task, path });
    }
    for (const child of task.children) walk(child, depth === 0 ? task.title : `${path} › ${task.title}`, depth + 1);
  };
  for (const tree of trees) walk(tree, "", 0);
  return days;
}

// Уровень цвета квадрата: 0 — пусто, 1 — одна задача, 2 — две, 3 — 3–4, 4 — пять и больше
function activityLevel(count) {
  return count === 0 ? 0 : count === 1 ? 1 : count === 2 ? 2 : count <= 4 ? 3 : 4;
}

// Серии: текущая (дни подряд хотя бы с одной закрытой задачей; сегодняшний пустой день серию ещё не рвёт)
// и лучшая за всё время
function streaks(days) {
  const today = startOfDay(new Date());
  let current = 0;
  let day = days.has(dayKey(today)) ? today : addDays(today, -1);
  while (days.has(dayKey(day))) { current++; day = addDays(day, -1); }
  const keys = [...days.keys()].sort();
  let best = 0, run = 0, prev = null;
  for (const key of keys) {
    const [y, m, d] = key.split("-").map(Number);
    const date = new Date(y, m - 1, d);
    run = prev && Math.round((date - prev) / DAY_MS) === 1 ? run + 1 : 1;
    best = Math.max(best, run);
    prev = date;
  }
  return { current, best };
}

// Конец текущей недели (воскресенье): сетка всегда из целых недель, неделя с понедельника
function endOfThisWeek() {
  const today = startOfDay(new Date());
  return addDays(today, (7 - today.getDay()) % 7);
}

function formatDay(date, withWeekday = false) {
  return date.toLocaleDateString(LOCALE, { day: "numeric", month: "short", ...(withWeekday ? { weekday: "short" } : {}) });
}

// Нарисовать вкладку: итоги, переключатель периода, сетка, список задач выбранного дня
function renderActivity() {
  if (document.body.dataset.view !== "activity") return;
  const days = closedByDay(currentTrees);
  const today = startOfDay(new Date());
  const end = activityEnd ?? endOfThisWeek();
  const start = addDays(end, -(activityRange - 1));
  const year = activityRange > 28;

  // Итоги: серия, лучшая серия, закрыто за период
  let total = 0;
  for (let d = new Date(start); d <= end; d = addDays(d, 1)) total += days.get(dayKey(d))?.length ?? 0;
  const { current, best } = streaks(days);
  const stat = (value, label, hint) => {
    const box = el("div", "act-stat");
    box.append(el("div", "act-stat-value", value), el("div", "act-stat-label", label));
    if (hint) box.title = hint;
    return box;
  };
  const daysWord = (n) => `${n} ${plural(n, "день", "дня", "дней")}`;
  const stats = el("div", "act-stats");
  stats.append(
    stat(`🔥 ${daysWord(current)}`, t("Серия"), t("Дни подряд, когда закрыта хотя бы одна задача. Сегодня ещё можно продолжить")),
    stat(daysWord(best), t("Лучшая серия")),
    stat(String(total), t("Закрыто за период")),
  );

  // Шапка периода: ‹ даты › и 4 недели / год
  const nav = el("div", "act-nav");
  const prev = el("button", "btn", "‹");
  prev.title = t("Раньше");
  prev.addEventListener("click", () => { activityEnd = addDays(end, -activityRange); activityDay = null; renderActivity(); });
  const next = el("button", "btn", "›");
  next.title = t("Позже");
  next.disabled = end >= endOfThisWeek();
  next.addEventListener("click", () => {
    const later = addDays(end, activityRange);
    activityEnd = later >= endOfThisWeek() ? null : later;
    activityDay = null;
    renderActivity();
  });
  // год у дат — когда период не целиком в текущем году; у начала — если он в другом году, чем конец
  const withYear = (date) => `${formatDay(date)} ${date.getFullYear()}`;
  const label = start.getFullYear() !== end.getFullYear() ? `${withYear(start)} — ${withYear(end)}`
    : end.getFullYear() !== today.getFullYear() ? `${formatDay(start)} — ${withYear(end)}` : `${formatDay(start)} — ${formatDay(end)}`;
  const range = el("span", "act-range", label);
  const mode = createSegmented(el("span"), [{ value: 28, label: t("4 недели") }, { value: 364, label: t("Год") }], (value) => {
    activityRange = value;
    activityEnd = null;
    activityDay = null;
    renderActivity();
  });
  mode.set(activityRange);
  nav.append(prev, range, next, mode.element);

  // Сетка: столбец — неделя, строка — день недели (пн сверху); будущие дни пустые и бледные
  const grid = el("div", `act-grid${year ? " act-year" : ""}`);
  const weekdays = el("div", "act-weekdays");
  for (let i = 0; i < 7; i++) {
    weekdays.append(el("span", "", addDays(new Date(2024, 0, 1), i).toLocaleDateString(LOCALE, { weekday: "short" })));
  }
  const weeks = el("div", "act-weeks");
  for (let w = 0; w < activityRange / 7; w++) {
    const column = el("div", "act-week");
    const monday = addDays(start, w * 7);
    // подпись месяца над неделей, в которой он начинается (в годовом виде)
    const month = el("span", "act-month");
    if (year && (w === 0 || monday.getMonth() !== addDays(monday, -7).getMonth())) {
      month.textContent = monday.toLocaleDateString(LOCALE, { month: "short" });
    }
    column.append(month);
    for (let d = 0; d < 7; d++) {
      const date = addDays(monday, d);
      const key = dayKey(date);
      const count = days.get(key)?.length ?? 0;
      const future = date > today;
      const cell = el("button", `act-cell l${activityLevel(count)}${future ? " future" : ""}${key === activityDay ? " selected" : ""}${key === dayKey(today) ? " today" : ""}`);
      if (!year) cell.textContent = date.getDate();
      cell.title = `${formatDay(date, true)}: ${count} ${plural(count, "задача", "задачи", "задач")}`;
      cell.disabled = future;
      cell.addEventListener("click", () => { activityDay = activityDay === key ? null : key; renderActivity(); });
      column.append(cell);
    }
    weeks.append(column);
  }
  grid.append(weekdays, weeks);

  // Легенда: меньше → больше
  const legend = el("div", "act-legend");
  legend.append(el("span", "", t("Меньше")));
  for (let l = 0; l <= 4; l++) legend.append(el("span", `act-cell l${l}`));
  legend.append(el("span", "", t("Больше")));

  // Задачи выбранного дня: клик — к задаче в списке
  const dayBox = el("div", "act-day");
  if (activityDay) {
    const [y, m, d] = activityDay.split("-").map(Number);
    const items = days.get(activityDay) ?? [];
    dayBox.append(el("h2", "", `${formatDay(new Date(y, m - 1, d), true)} · ${items.length} ${plural(items.length, "задача", "задачи", "задач")}`));
    const list = el("ul", "act-day-list");
    for (const { task, path } of items) {
      const li = el("li");
      li.append(el("span", "act-day-title", task.title), el("span", "act-day-path", path));
      li.addEventListener("click", () => { location.hash = `#/list/${task.id}`; });
      list.append(li);
    }
    if (!items.length) list.append(el("li", "empty-line", t("В этот день ничего не закрыто")));
    dayBox.append(list);
  } else {
    dayBox.append(el("p", "act-hint", t("Нажми на день — покажу, что закрыто")));
  }

  activityEl.replaceChildren(stats, nav, grid, legend, dayBox);
}

// Показать вкладку (из route) и перерисовывать при изменении задач
function showActivity() {
  renderActivity();
}
treeListeners.push(renderActivity);
