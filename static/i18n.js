// Язык интерфейса: ru (по умолчанию) или en; помнится в браузере, переключение перезагружает страницу.
// Тексты в коде пишутся по-русски и проходят через t(); английский берётся из словаря EN по русскому тексту.
// Названия задач, наград и материалов не переводятся — это данные пользователя
let LANG = "ru";
try { if (localStorage.getItem("lang") === "en") LANG = "en"; } catch {}
const LOCALE = LANG === "en" ? "en-GB" : "ru-RU";
document.documentElement.lang = LANG;

// Словарь: русский текст → английский. {name} — место для значения; у слов с числом — [одно, много]
const EN = {
  // Панель и навигация
  "Скрыть панель": "Hide sidebar",
  "Скрыть панель ( [ или ⌘\\ )": "Hide sidebar ( [ or ⌘\\ )",
  "Показать панель": "Show sidebar",
  "Показать панель ( [ или ⌘\\ )": "Show sidebar ( [ or ⌘\\ )",
  "Назад": "Back",
  "Вперёд": "Forward",
  "День": "Day",
  "Ночь": "Night",
  "Включить ночь (T)": "Switch to night (T)",
  "Включить день (T)": "Switch to day (T)",
  "Поиск": "Search",
  "Поиск ( / или ⌘K )": "Search ( / or ⌘K )",
  "Новая задача": "New task",
  "Закрытые задачи — вернуть в работу": "Closed tasks — bring back to work",
  "Выполненные": "Done",
  "Список": "List",
  "Граф": "Graph",
  "Канбан": "Kanban",
  "Материалы": "Materials",
  "Настройки": "Settings",
  "История": "History",
  "Закрытые": "Closed",
  "+ Задача": "+ Task",
  "Потяни, чтобы изменить ширину": "Drag to resize",
  "Найти — в названии, заметке, тегах, адресе": "Find — in title, note, tags, address",
  "Открытые задачи появятся здесь": "Opened tasks will appear here",
  "Большая: больше одного уровня вложенности": "Big: more than one level of nesting",

  // Настройки
  "Вид": "Appearance",
  "Тема": "Theme",
  "У каждой темы есть тёмный и светлый режим.": "Every theme has a dark and a light mode.",
  "Режим": "Mode",
  "Тёмный": "Dark",
  "Светлый": "Light",
  "Сова": "Owl",
  "Север": "Nord",
  "Язык": "Language",
  "Язык интерфейса. Названия задач не переводятся.": "Interface language. Task titles are not translated.",
  "Живой граф: плавность": "Live graph: smoothness",
  "Сколько раз в секунду перерисовывается «дышащий» граф. 30 — вдвое меньше работы для браузера: выбери, если граф подлагивает (телефон, слабый компьютер). Движение чуть спокойнее, на глаз почти не заметно. Когда тянешь узел или двигаешь обзор — всегда 60.":
    "How many times per second the “breathing” graph is redrawn. 30 is half the work for the browser: pick it if the graph stutters (phone, slow computer). Motion is a bit calmer, barely noticeable. While you drag a node or move the view it is always 60.",
  "60 кадров": "60 fps",
  "30 кадров": "30 fps",
  "Размер текста": "Text size",
  "Панель, список, канбан, материалы, редактор. Граф масштабируется колесом.": "Sidebar, list, kanban, materials, editor. The graph zooms with the wheel.",
  "Мельче": "Smaller",
  "Обычный": "Normal",
  "Крупнее": "Larger",
  "Ещё крупнее": "Largest",
  "Данные": "Data",
  "Бэкап": "Backup",
  "Вся база одним файлом: задачи, доски, награды, история баллов. При восстановлении текущие данные заменятся, а их копия останется на сервере.":
    "The whole database in one file: tasks, boards, rewards, points history. Restoring replaces the current data; a copy of it stays on the server.",
  "Скачать": "Download",
  "Восстановить…": "Restore…",
  "Удалить все данные": "Delete all data",
  "Все milestones, задачи, награды и история баллов. Вернуть можно только из бэкапа.": "All milestones, tasks, rewards and points history. Can only be recovered from a backup.",
  "Удалить…": "Delete…",

  // Граф
  "Настройки графа": "Graph settings",
  "Законченные": "Finished",
  "Развернуть все": "Expand all",
  "Живой граф": "Live graph",
  "Насколько сильно узлы расталкивают друг друга": "How strongly nodes push each other apart",
  "Отталкивание": "Repulsion",
  "Толщина связей": "Edge width",
  "Узлы": "Nodes",
  "Размер кружков": "Circle size",
  "Размер узлов": "Node size",
  "Размер подписей у узлов": "Node label size",
  "Длинные названия обрезаются; полное — при наведении на узел": "Long titles are cut; hover a node for the full one",
  "Кратко": "Short",
  "У веток вокруг узла — дуга процента выполнения": "A progress arc around nodes with branches",
  "Прогресс": "Progress",
  "Под названием — сколько осталось до срока: «через 5 дней»": "Under the title — time left until the due date: “in 5 days”",
  "Показать сроки": "Show due dates",
  "Вложенность": "Depth",
  "все": "all",
  "Сбросить вид по умолчанию": "Reset view to defaults",
  "Клик — новая подзадача · двойной — открыть · Alt + клик — свернуть ветку · правый — меню": "Click — new subtask · double — open · Alt + click — collapse branch · right — menu",
  "⤢ Показать отдельно": "⤢ Show separately",
  "☰ Показать в списке": "☰ Show in list",
  "⤢ Показать отдельно на графе": "⤢ Show separately on graph",
  "☰ Показать отдельно в списке": "☰ Show separately in list",
  "← Общий граф": "← Whole graph",
  "Вернуться на общий граф (Esc)": "Back to the whole graph (Esc)",
  "Все": "All",
  "Задача не найдена": "Task not found",
  "Показать отдельно": "Show separately",
  "Свёрнуто веток: {n}": "Collapsed branches: {n}",
  " · внутри закрытых: {n}": " · inside closed: {n}",
  "Ошибка: {message}": "Error: {message}",
  "Новая подзадача в «{title}» — Enter": "New subtask in “{title}” — Enter",
  "сегодня": "today",
  "завтра": "tomorrow",
  "вчера": "yesterday",
  "через {n}": "in {n}",
  "просрочено на {n}": "overdue by {n}",
  "день": ["day", "days"],

  // Редактор
  "Закрыть": "Close",
  "Название": "Title",
  "Можно дописать: ! приоритет · *3 оценка · x5 повторов · @5.12 срок · :: когда сделано · #родитель · ^ milestone":
    "You can add: ! priority · *3 estimate · x5 repeats · @5.12 due · :: done when · #parent · ^ milestone",
  "Когда считается сделанной?": "When is it done?",
  "Статус": "Status",
  "Где": "Where",
  "Перенести в другую задачу": "Move to another task",
  "Перенести в… (поиск)": "Move to… (search)",
  "Оценка": "Estimate",
  "По факту": "Actual",
  "Приоритет": "Priority",
  "Срок": "Due",
  "+ срок": "+ due",
  "Убрать срок": "Remove due date",
  "Мультизадача: сколько раз сделать (пусто — обычная задача)": "Multi-task: how many times to do it (empty — a normal task)",
  "Повторов": "Repeats",
  "Описание…": "Description…",
  "Сохранение…": "Saving…",
  "Сохранено": "Saved",
  "Сохранено: {notes}": "Saved: {notes}",
  "Изменено": "Changed",
  "У родителя вес считается по детям": "A parent's weight is the sum of its children",
  "✓ Выполнена": "✓ Done",
  "○ Отметить выполненной": "○ Mark as done",
  "Открыть снова": "Reopen",
  "Закрыть задачу": "Close task",
  "Открыта снова": "Reopened",
  "Повторов: от 2 до 100 или пусто": "Repeats: 2 to 100 or empty",
  "Выше": "Above",
  "Ниже": "Below",
  "Ниже · {n}": "Below · {n}",
  "Связанные": "Related",
  "◉ Показать на графе": "◉ Show on graph",
  "Открыть": "Open",
  "Новая подзадача — Enter · ! *3 x5 @5.12 :: …": "New subtask — Enter · ! *3 x5 @5.12 :: …",
  "Подзадача добавлена": "Subtask added",
  "Верхний уровень (milestone)": "Top level (milestone)",
  "Верхний уровень — сделать milestone": "Top level — make it a milestone",
  "Ничего не найдено": "Nothing found",
  "Перенесено": "Moved",
  "не загрузилось: {url}": "failed to load: {url}",

  // Список и меню задачи
  "ещё {n}": "{n} left",
  "Срок: {date}": "Due: {date}",
  "↩ Открыть снова": "↩ Reopen",
  "выбрать": "pick",
  "Изменить срок": "Change due date",
  "Задать срок": "Set due date",
  "нельзя: у подзадач есть свои подзадачи": "not possible: subtasks have their own subtasks",
  "Вернуть": "Restore",
  "Убрать с доски обратно в список (задача и подзадачи останутся как есть)": "Take off the board back to the list (the task and subtasks stay as they are)",
  "в «{title}»": "in “{title}”",
  "на доске нет колонки тем": "the board has no topics column",
  "+ в темы": "+ to topics",
  "Задача встанет в «Тему», её подзадачи — в колонку подзадач": "The task goes to “Topic”, its subtasks to the subtasks column",
  "✕ удалить": "✕ delete",
  "Удалить": "Delete",
  "Клик — +1 повтор; правый клик или долгое нажатие — −1": "Click — +1 repeat; right click or long press — −1",
  "Копилка и награды": "Points and rewards",
  "▸ показать подзадачи": "▸ show subtasks",
  "▾ скрыть подзадачи": "▾ hide subtasks",
  "Развернуть детей": "Expand children",
  "Оставить только детей, их подзадачи свернуть": "Keep only children, collapse their subtasks",
  "Повторы мультизадачи": "Multi-task repeats",
  "Чек-лист в описании задачи": "Checklist in the task description",
  "Пока нет milestones": "No milestones yet",
  "Закрыть «{title}» целиком?": "Close “{title}” entirely?",
  "Внутри открытых задач: {n}. Закроются все.": "Open tasks inside: {n}. All of them will be closed.",
  "Закрыть всё": "Close all",
  "«{title}» закрыта": "“{title}” closed",
  "Найти среди выполненных": "Search done tasks",
  "{n} назад": "{n} ago",
  "Выполненных задач пока нет": "No done tasks yet",
  "Да": "Yes",
  "Отмена": "Cancel",
  "Не получилось": "Something went wrong",
  "Понятно": "OK",
  "Удалить «{title}»?": "Delete “{title}”?",
  "Вместе с ней удалятся все задачи внутри: {n}.": "All tasks inside will be deleted too: {n}.",
  "Новая задача в «{title}» — Enter": "New task in “{title}” — Enter",
  "Новая подзадача — Enter и следующая, Esc — закрыть": "New subtask — Enter and the next one, Esc — close",
  "+ подзадача": "+ subtask",
  "Добавить подзадачу": "Add subtask",
  "Восстановить из «{name}»?": "Restore from “{name}”?",
  "Все текущие задачи, доски и награды заменятся данными из файла. Копия текущей базы останется на сервере.":
    "All current tasks, boards and rewards will be replaced with the file's data. A copy of the current database stays on the server.",
  "Восстановить": "Restore",
  "Не восстановлено": "Not restored",
  "Задач: {tasks}, наград: {rewards}.": "Tasks: {tasks}, rewards: {rewards}.",
  "Восстановлено": "Restored",
  "Это удалит ВСЕ milestones, задачи, награды и историю баллов.\nВернуть можно только из бэкапа.\n\nЧтобы подтвердить, напиши: удалить":
    "This deletes ALL milestones, tasks, rewards and points history.\nIt can only be recovered from a backup.\n\nTo confirm, type: delete",
  "удалить": "delete",
  "Нужно написать слово «удалить».": "You need to type the word “delete”.",
  "Не удалено": "Not deleted",

  // Быстрое добавление и мастер
  "приоритет": "priority",
  "оценка {n}": "estimate {n}",
  "срок {due}": "due {due}",
  "когда сделано": "done when",
  "теперь milestone": "now a milestone",
  "в: {title}": "in: {title}",
  "«{query}» не найдено": "“{query}” not found",
  "! приоритет · #родитель · *3 оценка · x5 повторов · @5.12 срок · ^ milestone · :: когда сделано · Enter — карточка · ⌘Enter — сразу":
    "! priority · #parent · *3 estimate · x5 repeats · @5.12 due · ^ milestone · :: done when · Enter — card · ⌘Enter — right away",
  "⚑ приоритет": "⚑ priority",
  "# «{query}» не найдено": "# “{query}” not found",
  "×{n} повторов": "×{n} repeats",
  "срок: {due}": "due: {due}",
  "готово, когда: {text}": "done when: {text}",
  "Укажи #родителя или ^ для milestone — или Enter для карточки": "Add #parent or ^ for a milestone — or Enter for the card",
  "Сформулируй цель": "Describe the goal",
  "Выбери, внутри какой задачи она будет": "Choose which task it goes into",
  "Конкретная, измеримая цель": "A specific, measurable goal",
  "Не «Linux», а «Ответить на основные вопросы собеседования по Linux»": "Not “Linux”, but “Answer the main Linux interview questions”",
  "Например: прошёл 3 mock-интервью без подсказок": "For example: passed 3 mock interviews without hints",
  "Внутри задачи": "Inside task",
  "Поиск — ↑↓ выбрать": "Search — ↑↓ to pick",
  "Enter — создать · Shift+Enter — новая строка · Esc — отмена": "Enter — create · Shift+Enter — new line · Esc — cancel",
  "Создать": "Create",

  // Поиск
  "Поиск: текст · ! приоритет · #ветка · *5 оценка · ^ milestones": "Search: text · ! priority · #branch · *5 estimate · ^ milestones",
  "⚑ Приоритет": "⚑ Priority",
  "Без оценки": "No estimate",
  "↑↓ — выбрать · Enter — показать отдельно · Shift+Enter — открыть · Esc — закрыть": "↑↓ — pick · Enter — show separately · Shift+Enter — open · Esc — close",
  "Открытые": "Open",

  // Копилка
  "баллов": "points",
  "балл": ["point", "points"],
  "Спишется: {n}. История останется.": "Will be written off: {n}. The history stays.",
  "Спишется {n}.": "{n} will be written off.",
  "Списать все баллы копилки": "Write off all points",
  "Сбросить": "Reset",
  "Награды": "Rewards",
  "Новая награда": "New reward",
  "Цена": "Cost",
  "Добавить": "Add",
  "удалённая задача": "deleted task",
  "Отмена: {title}": "Undone: {title}",
  "Сброс копилки": "Points reset",
  "Награда: {title}": "Reward: {title}",
  "удалённая награда": "deleted reward",
  "Забрать": "Claim",
  "Удалить награду": "Delete reward",
  "Наград пока нет — добавь первую ниже": "No rewards yet — add the first one below",
  "Закрой задачу — здесь появятся баллы": "Close a task — points will appear here",
  "Сбросить копилку «{title}»?": "Reset points of “{title}”?",
  "Забрать «{title}»?": "Claim “{title}”?",
  "Удалить награду «{title}»?": "Delete reward “{title}”?",
  "Прошлые покупки останутся в истории.": "Past claims stay in the history.",

  // Активность
  "Активность": "Activity",
  "🔥 Серия {n} · лучшая {best}": "🔥 Streak {n} · best {best}",
  "Дни подряд, когда закрыта хотя бы одна задача. Сегодня ещё можно продолжить": "Days in a row with at least one closed task. You can still continue it today",
  "Раньше": "Earlier",
  "Позже": "Later",
  "Меньше": "Less",
  "Больше": "More",
  "В этот день ничего не закрыто": "Nothing closed that day",
  "Нажми на день — покажу, что закрыто": "Tap a day to see what was closed",
  "задача": ["task", "tasks"],

  // Канбан
  "Сначала создай milestone": "Create a milestone first",
  "+ колонка": "+ column",
  "темы": "topics",
  "подзадачи тем": "topic subtasks",
  "тема": "topic",
  "подзадачи": "subtasks",
  "Задач / лимит": "Tasks / limit",
  "Задач": "Tasks",
  "Настроить колонку": "Column settings",
  "подзадачи {done}/{all}": "subtasks {done}/{all}",
  "лимит колонки": "column limit",
  "+ взять задачу": "+ take a task",
  "Найти задачу — Enter взять, Esc отмена": "Find a task — Enter to take, Esc to cancel",
  "без срока": "no due date",
  "тема, подзадач: {n}": "topic, subtasks: {n}",
  "закрыта — откроется": "closed — will reopen",
  "Нет подходящих задач без подзадач": "No matching tasks without subtasks",
  "Нужен срок": "Due date needed",
  "Чтобы взять «{title}» на доску, поставь срок.": "To put “{title}” on the board, set a due date.",
  "Сегодня": "Today",
  "Завтра": "Tomorrow",
  "Через 3 дня": "In 3 days",
  "Через неделю": "In a week",
  "Другая дата": "Other date",
  "Колонка {n}": "Column {n}",
  "нет": "none",
  "Лимит задач": "Task limit",
  "Задача в этой колонке считается выполненной": "A task in this column counts as done",
  "обычная": "normal",
  "Взятая задача с подзадачами встаёт в колонку тем, её подзадачи — в колонку подзадач": "A taken task with subtasks goes to the topics column, its subtasks to the subtasks column",
  "Роль": "Role",
  "← влево": "← left",
  "вправо →": "right →",
  "Порядок": "Order",
  "✕ удалить колонку": "✕ delete column",
  "Удалить колонку «{title}»?": "Delete column “{title}”?",
  "Задачи из неё ({n}) уйдут с доски, но останутся в списке.": "Its tasks ({n}) leave the board but stay in the list.",

  // Фильтр
  "просрочено": "overdue",
  "неделя": "week",
  "в канбане": "on kanban",
  "Снять": "Remove",
  "⚑ только с приоритетом": "⚑ priority only",
  "×N мультизадачи": "×N multi-tasks",
  "Ещё": "More",
  "сбросить всё": "reset all",
  "Фильтр": "Filter",
  "Фильтр · {n}": "Filter · {n}",
  "Текст — в названии и описании": "Text — in title and description",
  "Под фильтр ничего не подходит": "Nothing matches the filter",

  // Материалы
  "{n} Б": "{n} B",
  "{n} КБ": "{n} KB",
  "{n} МБ": "{n} MB",
  "Пока пусто. Добавь папку или ссылку ниже — или перетащи сюда файлы.": "Empty so far. Add a folder or a link below — or drop files here.",
  "Добавить в папку": "Add to folder",
  "Добавить в «{title}» — ссылка или папка": "Add to “{title}” — link or folder",
  "Ссылка или название папки — Enter · #тег · :: заметка · ⌘V — файл": "Link or folder name — Enter · #tag · :: note · ⌘V — file",
  "+ файл": "+ file",
  "🔗 ссылка {host}": "🔗 link {host}",
  "📁 папка «{title}»": "📁 folder “{title}”",
  "заметка: {note}": "note: {note}",
  "Ошибка {status}": "Error {status}",
  "Адрес": "Address",
  "Заметка": "Note",
  "что это и зачем": "what it is and why",
  "Теги": "Tags",
  "через запятую: cka, видео": "comma separated: cka, video",
  "— корень —": "— root —",
  "Папка": "Folder",
  "Вместе с ней удалится всё внутри: {n}.": "Everything inside is deleted too: {n}.",
  "Файл сотрётся с сервера.": "The file will be erased from the server.",

  // Сообщения сервера, которые видны в окнах
  "задача уже закрыта": "the task is already closed",
  "задача уже открыта": "the task is already open",
  "родитель не найден": "parent not found",
  "нельзя перенести задачу внутрь самой себя": "a task can't be moved into itself",
  "нельзя перенести папку внутрь самой себя": "a folder can't be moved into itself",
  "у родителя вес считается по детям": "a parent's weight is the sum of its children",
  "не хватает баллов": "not enough points",
  "milestone на доску не берётся": "a milestone can't go on the board",
  "на доску можно взять задачу, у подзадач которой нет своих подзадач": "only a task whose subtasks have no subtasks can go on the board",
  "чтобы взять задачу на доску, поставь ей срок": "set a due date to put the task on the board",
  "на доске нужны колонка тем и колонка подзадач — назначь их в меню колонки (⋯)": "the board needs a topics column and a subtasks column — assign them in the column menu (⋯)",
};

// Сообщения сервера с числами и названиями — шаблоном (русский текст → английский)
const EN_SERVER = [
  [/^Колонка «(.+)» заполнена: (\d+) из (\d+)\. Убери из неё задачу или подними лимит в меню колонки \(⋯\)\.$/,
   "Column “$1” is full: $2 of $3. Remove a task from it or raise the limit in the column menu (⋯)."],
  [/^В колонке «(.+)» не хватит места для (\d+) подзадач\. Освободи место или подними лимит в меню колонки \(⋯\)\.$/,
   "Column “$1” has no room for $2 subtasks. Free some space or raise the limit in the column menu (⋯)."],
];

// Перевести текст; {name} заменяется на params.name. На русском и без перевода в словаре — как есть
function t(text, params) {
  let out = text;
  if (LANG === "en") {
    const found = EN[text];
    if (typeof found === "string") out = found;
    else for (const [pattern, replacement] of EN_SERVER) if (pattern.test(text)) out = text.replace(pattern, replacement);
  }
  return params ? out.replace(/\{(\w+)\}/g, (match, key) => String(params[key] ?? match)) : out;
}

// Слово при числе: по-русски — три формы (1 день, 3 дня, 5 дней), по-английски — две из словаря по первой форме
function plural(n, one, few, many) {
  if (LANG === "en" && Array.isArray(EN[one])) return EN[one][n === 1 ? 0 : 1];
  const mod10 = n % 10, mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

// Разметка страницы: текст и подсказки (title, placeholder, aria-label) — по словарю
function translatePage(root) {
  if (LANG === "ru") return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.nodeValue.replace(/\s+/g, " ").trim();
    if (!text || node.parentElement?.closest("script, style")) continue;
    const found = EN[text];
    if (typeof found === "string") node.nodeValue = node.nodeValue.replace(/\S[\s\S]*\S|\S/, found);
  }
  for (const element of root.querySelectorAll("[title], [placeholder], [aria-label]")) {
    for (const attr of ["title", "placeholder", "aria-label"]) {
      const value = element.getAttribute(attr);
      if (value && typeof EN[value.trim()] === "string") element.setAttribute(attr, EN[value.trim()]);
    }
  }
}
translatePage(document.body);
