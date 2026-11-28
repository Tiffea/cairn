import shutil
import sqlite3
from datetime import datetime
from pathlib import Path

from flask import current_app, g

SCHEMA = Path(__file__).parent / "schema.sql"


# Одно подключение на запрос: открыть при первом вызове, дальше брать из g
def get_db():
    if "db" not in g:
        g.db = sqlite3.connect(current_app.config["DATABASE"])
        g.db.row_factory = sqlite3.Row
        g.db.execute("PRAGMA foreign_keys = ON")
    return g.db


# Закрыть подключение после запроса (даже если запрос упал)
def close_db(exc=None):
    db = g.pop("db", None)
    if db is not None:
        db.close()


# Колонки, добавленные после первого запуска: (таблица, колонка, определение)
NEW_COLUMNS = [
    ("tasks", "done_criteria", "TEXT"),
    ("tasks", "priority", "INTEGER NOT NULL DEFAULT 0 CHECK (priority IN (0, 1))"),
    ("tasks", "repeat_target", "INTEGER CHECK (repeat_target IS NULL OR repeat_target BETWEEN 2 AND 100)"),
    ("tasks", "repeat_done", "INTEGER NOT NULL DEFAULT 0 CHECK (repeat_done >= 0)"),
    ("tasks", "due_date", "TEXT"),
    ("tasks", "board_column_id", "INTEGER REFERENCES board_columns(id) ON DELETE SET NULL"),
    ("tasks", "board_position", "INTEGER NOT NULL DEFAULT 0"),
    ("board_columns", "role", "TEXT CHECK (role IS NULL OR role IN ('topic', 'children'))"),
]


# Создать таблицы из schema.sql; существующие не трогает
def init_db():
    db = get_db()
    db.executescript(SCHEMA.read_text())
    migrate(db)
    migrate_scale(db, current_app.config["DATABASE"])
    migrate_default_points(db)
    migrate_topic_column(db)
    migrate_children_column(db)
    migrate_points_reset(db)


# Дописать в старую базу колонки, которых в ней ещё нет
def migrate(db):
    for table, column, definition in NEW_COLUMNS:
        existing = {row["name"] for row in db.execute(f"PRAGMA table_info({table})")}
        if column not in existing:
            db.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")
    db.commit()


# Один раз: задачам без оценки (0) ставится 1 — новая задача по умолчанию стоит 1.
# Номер уже сделанных разовых миграций хранится в PRAGMA user_version
def migrate_default_points(db):
    if db.execute("PRAGMA user_version").fetchone()[0] >= 1:
        return
    db.execute("UPDATE tasks SET story_points = 1 WHERE story_points = 0 AND parent_id IS NOT NULL")
    db.execute("PRAGMA user_version = 1")
    db.commit()


# Разово (версия 2): «Менее релевантно» → «Тема» с ролью topic, «Эта неделя» получает роль children
def migrate_topic_column(db):
    if db.execute("PRAGMA user_version").fetchone()[0] >= 2:
        return
    db.execute("UPDATE board_columns SET title = 'Тема', role = 'topic' WHERE title = 'Менее релевантно'")
    db.execute("UPDATE board_columns SET role = 'children' WHERE title = 'Эта неделя'")
    db.execute("PRAGMA user_version = 2")
    db.commit()


# Разово (версия 3): колонка подзадач тем «Эта неделя» → «Подзадачи»
def migrate_children_column(db):
    if db.execute("PRAGMA user_version").fetchone()[0] >= 3:
        return
    db.execute("UPDATE board_columns SET title = 'Подзадачи' WHERE title = 'Эта неделя' AND role = 'children'")
    db.execute("PRAGMA user_version = 3")
    db.commit()


# Разово (версия 4): в журнал баллов добавлена причина 'reset' — сброс копилки.
# SQLite не умеет менять CHECK, поэтому таблица points пересоздаётся (на неё никто не ссылается)
def migrate_points_reset(db):
    if db.execute("PRAGMA user_version").fetchone()[0] >= 4:
        return
    table_sql = db.execute("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'points'").fetchone()[0]
    if "'reset'" not in table_sql:
        schema = SCHEMA.read_text()
        start = schema.index("CREATE TABLE IF NOT EXISTS points (")
        create_new = schema[start:schema.index(");", start) + 2].replace(
            "CREATE TABLE IF NOT EXISTS points (", "CREATE TABLE points_new (")
        columns = "id, milestone_id, amount, reason, task_id, reward_id, created_at"
        db.commit()
        with db:
            db.execute(create_new)
            db.execute(f"INSERT INTO points_new ({columns}) SELECT {columns} FROM points")
            db.execute("DROP TABLE points")
            db.execute("ALTER TABLE points_new RENAME TO points")
            db.execute("CREATE INDEX IF NOT EXISTS idx_points_milestone ON points(milestone_id)")
    db.execute("PRAGMA user_version = 4")
    db.commit()


# Подключить базу к приложению: закрытие после запросов + создание таблиц при старте
def init_app(app):
    app.teardown_appcontext(close_db)
    with app.app_context():
        init_db()


# Перевод старой шкалы 0,1,2,3,5,8,13 на 1–5: 5→4, 8→5, 13→5, остальное как было.
# SQLite не умеет менять CHECK, поэтому таблица tasks пересоздаётся; перед этим — копия файла базы
SCALE_MAP = "CASE {col} WHEN 5 THEN 4 WHEN 8 THEN 5 WHEN 13 THEN 5 ELSE {col} END"
TASK_COLUMNS = ("id, parent_id, title, description, done_criteria, priority, repeat_target, repeat_done, due_date, "
                "board_column_id, board_position, "
                "story_points, actual_points, status, position, created_at, done_at")


def migrate_scale(db, path):
    table_sql = db.execute("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'tasks'").fetchone()[0]
    if "8, 13" not in table_sql:
        return
    path = Path(path)
    if path.exists():
        shutil.copy(path, path.with_name(f"{path.name}.before-scale-{datetime.now():%Y%m%d-%H%M%S}"))

    schema = SCHEMA.read_text()
    start = schema.index("CREATE TABLE IF NOT EXISTS tasks (")
    create_new = schema[start:schema.index(");", start) + 2].replace(
        "CREATE TABLE IF NOT EXISTS tasks (", "CREATE TABLE tasks_new (")
    select = TASK_COLUMNS.replace("story_points,", SCALE_MAP.format(col="story_points") + ",").replace(
        "actual_points,", SCALE_MAP.format(col="actual_points") + ",")

    db.commit()
    db.execute("PRAGMA foreign_keys = OFF")
    with db:
        db.execute(create_new)
        db.execute(f"INSERT INTO tasks_new ({TASK_COLUMNS}) SELECT {select} FROM tasks")
        db.execute("DROP TABLE tasks")
        db.execute("ALTER TABLE tasks_new RENAME TO tasks")
        db.execute("CREATE INDEX IF NOT EXISTS idx_tasks_parent ON tasks(parent_id)")
    db.execute("PRAGMA foreign_keys = ON")
