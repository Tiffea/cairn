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
