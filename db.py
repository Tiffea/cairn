import sqlite3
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
]


# Создать таблицы из schema.sql; существующие не трогает
def init_db():
    db = get_db()
    db.executescript(SCHEMA.read_text())
    migrate(db)


# Дописать в старую базу колонки, которых в ней ещё нет
def migrate(db):
    for table, column, definition in NEW_COLUMNS:
        existing = {row["name"] for row in db.execute(f"PRAGMA table_info({table})")}
        if column not in existing:
            db.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")
    db.commit()


# Подключить базу к приложению: закрытие после запросов + создание таблиц при старте
def init_app(app):
    app.teardown_appcontext(close_db)
    with app.app_context():
        init_db()
