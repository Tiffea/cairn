import pytest

from app import create_app
from db import get_db


# Приложение на временной базе в папке теста
@pytest.fixture
def app(tmp_path):
    return create_app(tmp_path / "test.db")


# HTTP-клиент для запросов к API
@pytest.fixture
def client(app):
    return app.test_client()


# Вставить задачи прямо в базу: insert(id=..., parent_id=..., ...)
@pytest.fixture
def insert(app):
    def _insert(**fields):
        with app.app_context():
            db = get_db()
            cols = ", ".join(fields)
            marks = ", ".join("?" for _ in fields)
            db.execute(f"INSERT INTO tasks ({cols}) VALUES ({marks})", tuple(fields.values()))
            db.commit()
    return _insert
