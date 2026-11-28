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

  // Серия — одной строкой рядом с легендой (без отдельных карточек)
  const { current, best } = streaks(days);
  const daysWord = (n) => `${n} ${plural(n, "день", "дня", "дней")}`;
  const streak = el("span", "act-streak",
    t("🔥 Серия {n} · лучшая {best}", { n: daysWord(current), best: daysWord(best) }));
  streak.title = t("Дни подряд, когда закрыта хотя бы одна задача. Сегодня ещё можно продолжить");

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

  // Ячейка дня: цвет по числу закрытых задач; будущие дни бледные и не нажимаются
  const dayCell = (date, withNumber) => {
    const key = dayKey(date);
    const count = days.get(key)?.length ?? 0;
    const future = date > today;
    const cell = el("button", `act-cell l${activityLevel(count)}${future ? " future" : ""}${key === activityDay ? " selected" : ""}${key === dayKey(today) ? " today" : ""}`);
    if (withNumber) cell.textContent = date.getDate();
    cell.title = `${formatDay(date, true)}: ${count} ${plural(count, "задача", "задачи", "задач")}`;
    cell.disabled = future;
    cell.addEventListener("click", () => { activityDay = activityDay === key ? null : key; renderActivity(); });
    return cell;
  };
  const weekdayName = (i) => addDays(new Date(2024, 0, 1), i).toLocaleDateString(LOCALE, { weekday: "short" });

  let grid;
  if (!year) {
    // 4 недели — как календарь: строка — неделя, столбцы — дни недели (пн слева), сверху их названия
    grid = el("div", "act-calendar");
    for (let i = 0; i < 7; i++) grid.append(el("span", "act-wd", weekdayName(i)));
    for (let d = 0; d < activityRange; d++) grid.append(dayCell(addDays(start, d), true));
  } else {
    // Год — как в GitHub: столбец — неделя, строка — день недели, сверху месяцы
    grid = el("div", "act-grid act-year");
    const weekdays = el("div", "act-weekdays");
    for (let i = 0; i < 7; i++) weekdays.append(el("span", "", weekdayName(i)));
    const weeks = el("div", "act-weeks");
    for (let w = 0; w < activityRange / 7; w++) {
      const column = el("div", "act-week");
      const monday = addDays(start, w * 7);
      const month = el("span", "act-month");
      if (w === 0 || monday.getMonth() !== addDays(monday, -7).getMonth()) {
        month.textContent = monday.toLocaleDateString(LOCALE, { month: "short" });
      }
      column.append(month);
      for (let d = 0; d < 7; d++) column.append(dayCell(addDays(monday, d), false));
      weeks.append(column);
    }
    grid.append(weekdays, weeks);
  }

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

  // сетка и легенда одной ширины (легенда — под правым краем сетки), ниже — серия
  const box = el("div", "act-box");
  box.append(grid, legend);
  activityEl.replaceChildren(nav, box, streak, dayBox);
}

// Показать вкладку (из route) и перерисовывать при изменении задач
function showActivity() {
  renderActivity();
}
treeListeners.push(renderActivity);
