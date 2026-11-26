-- Дерево задач: мегапроект, проекты, подпроекты и задачи в одной таблице
CREATE TABLE IF NOT EXISTS tasks (
    -- Номер и ссылка на родителя (пусто у мегапроекта; удаление родителя удаляет ветку)
    id            INTEGER PRIMARY KEY,
    parent_id     INTEGER REFERENCES tasks(id) ON DELETE CASCADE,

    -- Название и описание
    title         TEXT NOT NULL,
    description   TEXT,

    -- Вес: оценка и поправка по факту, только значения шкалы
    story_points  INTEGER NOT NULL DEFAULT 0
                  CHECK (story_points IN (0, 1, 2, 3, 5, 8, 13)),
    actual_points INTEGER
                  CHECK (actual_points IS NULL OR actual_points IN (0, 1, 2, 3, 5, 8, 13)),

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
