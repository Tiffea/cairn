import sqlite3

from app import create_app


# Старая база без новых колонок получает их при запуске, данные на месте
def test_migrate_adds_columns(tmp_path):
    path = tmp_path / "old.db"
    old = sqlite3.connect(path)
    old.execute("CREATE TABLE tasks (id INTEGER PRIMARY KEY, parent_id INTEGER, title TEXT NOT NULL, "
                "description TEXT, story_points INTEGER NOT NULL DEFAULT 0, actual_points INTEGER, "
                "status TEXT NOT NULL DEFAULT 'open', position INTEGER NOT NULL DEFAULT 0, "
                "created_at TEXT NOT NULL DEFAULT (datetime('now')), done_at TEXT)")
    old.execute("INSERT INTO tasks (title) VALUES ('старая')")
    old.commit()
    old.close()
    client = create_app(path).test_client()
    tree = client.get("/api/tasks/1/tree").json
    assert (tree["title"], tree["priority"], tree["done_criteria"]) == ("старая", 0, None)
