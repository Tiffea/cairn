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


# Создать таблицы из schema.sql; существующие не трогает
def init_db():
    get_db().executescript(SCHEMA.read_text())


# Подключить базу к приложению: закрытие после запросов + создание таблиц при старте
def init_app(app):
    app.teardown_appcontext(close_db)
    with app.app_context():
        init_db()
