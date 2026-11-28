-- Дерево задач: milestone, проекты, подпроекты и задачи в одной таблице
CREATE TABLE IF NOT EXISTS tasks (
    -- Номер и ссылка на родителя (пусто у milestone; удаление родителя удаляет ветку)
    id            INTEGER PRIMARY KEY,
    parent_id     INTEGER REFERENCES tasks(id) ON DELETE CASCADE,

    -- Название, описание, когда считается сделанной, приоритет (0/1)
    title         TEXT NOT NULL,
    description   TEXT,
    done_criteria TEXT,
    priority      INTEGER NOT NULL DEFAULT 0 CHECK (priority IN (0, 1)),

    -- Мультизадача: сколько раз сделать (пусто — обычная задача) и сколько уже сделано
    repeat_target INTEGER CHECK (repeat_target IS NULL OR repeat_target BETWEEN 2 AND 100),
    repeat_done   INTEGER NOT NULL DEFAULT 0 CHECK (repeat_done >= 0),

    -- Срок: дата ГГГГ-ММ-ДД или пусто
    due_date      TEXT,

    -- Канбан: колонка доски milestone (пусто — задачи нет на доске) и место в колонке
    board_column_id INTEGER REFERENCES board_columns(id) ON DELETE SET NULL,
    board_position  INTEGER NOT NULL DEFAULT 0,

    -- Вес: оценка 1–5 (0 — без оценки) и поправка по факту, только значения шкалы
    story_points  INTEGER NOT NULL DEFAULT 0
                  CHECK (story_points BETWEEN 0 AND 5),
    actual_points INTEGER
                  CHECK (actual_points IS NULL OR actual_points BETWEEN 0 AND 5),

    -- Статус и порядок среди соседей
    status        TEXT NOT NULL DEFAULT 'open'
                  CHECK (status IN ('open', 'done')),
    position      INTEGER NOT NULL DEFAULT 0,

    -- Даты в UTC
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    done_at       TEXT
);

-- Быстрый поиск детей узла
CREATE INDEX IF NOT EXISTS idx_tasks_parent ON tasks(parent_id);

-- Колонки канбан-доски milestone: название, порядок, лимит задач (пусто — без лимита),
-- колонка «готово» (задача в ней закрыта; такая колонка у доски одна или нет вовсе)
CREATE TABLE IF NOT EXISTS board_columns (
    id            INTEGER PRIMARY KEY,
    milestone_id  INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    title         TEXT NOT NULL,
    position      INTEGER NOT NULL DEFAULT 0,
    wip_limit     INTEGER CHECK (wip_limit IS NULL OR wip_limit > 0),
    is_done       INTEGER NOT NULL DEFAULT 0 CHECK (is_done IN (0, 1)),
    -- Роль: topic — сюда встаёт взятая задача с подзадачами, children — сюда её подзадачи
    role          TEXT CHECK (role IS NULL OR role IN ('topic', 'children')),
    created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_board_columns_milestone ON board_columns(milestone_id);

-- Материалы milestone: дерево папок, ссылок и файлов. Файл лежит на диске рядом с базой (files/<stored>)
CREATE TABLE IF NOT EXISTS materials (
    id            INTEGER PRIMARY KEY,
    milestone_id  INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    parent_id     INTEGER REFERENCES materials(id) ON DELETE CASCADE,
    kind          TEXT NOT NULL CHECK (kind IN ('folder', 'link', 'file')),
    title         TEXT NOT NULL,
    url           TEXT,
    note          TEXT,
    tags          TEXT,
    stored        TEXT,
    mime          TEXT,
    size          INTEGER,
    position      INTEGER NOT NULL DEFAULT 0,
    created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_materials_milestone ON materials(milestone_id);

-- Награды milestone: название и цена в баллах
CREATE TABLE IF NOT EXISTS rewards (
    id            INTEGER PRIMARY KEY,
    milestone_id  INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    title         TEXT NOT NULL,
    cost          INTEGER NOT NULL CHECK (cost > 0),
    created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Журнал баллов: каждое начисление и списание; баланс milestone = сумма amount
CREATE TABLE IF NOT EXISTS points (
    id            INTEGER PRIMARY KEY,
    milestone_id  INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    amount        INTEGER NOT NULL,
    reason        TEXT NOT NULL CHECK (reason IN ('task_done', 'task_reopened', 'reward', 'reset')),
    task_id       INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
    reward_id     INTEGER REFERENCES rewards(id) ON DELETE SET NULL,
    created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_points_milestone ON points(milestone_id);
CREATE INDEX IF NOT EXISTS idx_rewards_milestone ON rewards(milestone_id);
