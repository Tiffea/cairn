import sqlite3

from app import create_app

OLD_TASKS = """CREATE TABLE tasks (
    id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES tasks(id) ON DELETE CASCADE,
    title TEXT NOT NULL, description TEXT,
    story_points INTEGER NOT NULL DEFAULT 0 CHECK (story_points IN (0, 1, 2, 3, 5, 8, 13)),
    actual_points INTEGER CHECK (actual_points IS NULL OR actual_points IN (0, 1, 2, 3, 5, 8, 13)),
    status TEXT NOT NULL DEFAULT 'open', position INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')), done_at TEXT)"""


# Старая шкала 0–13 переводится в 1–5, остальные поля и копилка на месте, рядом — копия файла
def test_migrate_scale(tmp_path):
    path = tmp_path / "old.db"
    old = sqlite3.connect(path)
    old.execute(OLD_TASKS)
    old.executemany("INSERT INTO tasks (id, parent_id, title, story_points, actual_points) VALUES (?, ?, ?, ?, ?)",
                    [(1, None, "M", 0, None), (2, 1, "a", 13, 8), (3, 1, "b", 5, None), (4, 1, "c", 3, None)])
    old.commit()
    old.close()

    client = create_app(path).test_client()
    tree = client.get("/api/tasks/1/tree").json
    assert [(c["title"], c["story_points"], c["actual_points"]) for c in tree["children"]] == [
        ("a", 5, 5), ("b", 4, None), ("c", 3, None)]
    assert client.post("/api/tasks", json={"title": "x", "parent_id": 1, "story_points": 8}).status_code == 400
    assert list(tmp_path.glob("old.db.before-scale-*"))
    # повторный запуск ничего не меняет
    assert create_app(path).test_client().get("/api/tasks/1/tree").json["weight"] == tree["weight"]


# Новая задача по умолчанию стоит 1 (и 0 превращается в 1); milestone — 0
def test_default_one_point(client):
    m = client.post("/api/tasks", json={"title": "M", "story_points": 3}).json
    assert m["story_points"] == 0
    assert client.post("/api/tasks", json={"title": "a", "parent_id": m["id"]}).json["story_points"] == 1
    assert client.post("/api/tasks", json={"title": "b", "parent_id": m["id"], "story_points": 0}).json["story_points"] == 1


# Разовая миграция: старые задачи с 0 получают 1, но только один раз
def test_migrate_default_points(tmp_path):
    path = tmp_path / "db.db"
    app = create_app(path)
    db = sqlite3.connect(path)
    db.execute("PRAGMA user_version = 0")
    db.executemany("INSERT INTO tasks (id, parent_id, title, story_points) VALUES (?, ?, ?, ?)",
                   [(1, None, "M", 0), (2, 1, "a", 0), (3, 1, "b", 4)])
    db.commit()
    db.close()
    create_app(path)
    db = sqlite3.connect(path)
    assert db.execute("SELECT id, story_points FROM tasks ORDER BY id").fetchall() == [(1, 0), (2, 1), (3, 4)]
    db.execute("UPDATE tasks SET story_points = 0 WHERE id = 2")
    db.commit()
    create_app(path)
    assert db.execute("SELECT story_points FROM tasks WHERE id = 2").fetchone() == (0,)
    assert app


# Разовые миграции v2–v3: «Менее релевантно» → «Тема» (topic), «Эта неделя» → «Подзадачи» (children)
def test_migrate_topic_column(tmp_path):
    path = tmp_path / "db.db"
    client = create_app(path).test_client()
    client.post("/api/tasks", json={"title": "M"})
    db = sqlite3.connect(path)
    db.execute("DELETE FROM board_columns")
    db.executemany("INSERT INTO board_columns (milestone_id, title, position) VALUES (1, ?, ?)",
                   [("Сегодня", 0), ("Эта неделя", 1), ("Менее релевантно", 2)])
    db.execute("PRAGMA user_version = 1")
    db.commit()
    create_app(path)
    assert db.execute("SELECT title, role FROM board_columns ORDER BY position").fetchall() == [
        ("Сегодня", None), ("Подзадачи", "children"), ("Тема", "topic")]
