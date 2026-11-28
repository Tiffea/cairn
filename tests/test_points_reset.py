import sqlite3

from app import create_app


# milestone 1 → лист 2 (5) и лист 3 (4); лист 2 закрыт — в копилке 5
def setup(client, insert):
    insert(id=1, title="M")
    insert(id=2, parent_id=1, title="a", story_points=5)
    insert(id=3, parent_id=1, title="b", story_points=4)
    client.post("/api/tasks/2/close")


# Сброс: баланс 0, в истории строка «reset» на минус весь баланс
def test_reset_points(client, insert):
    setup(client, insert)
    resp = client.post("/api/milestones/1/points/reset")
    assert resp.json == {"balance": 0, "reset": 5}
    points = client.get("/api/milestones/1/points").json
    assert points["balance"] == 0
    assert (points["history"][0]["reason"], points["history"][0]["amount"]) == ("reset", -5)


# Пустая копилка — сброс ничего не пишет; не milestone — 404
def test_reset_empty_and_404(client, insert):
    insert(id=1, title="M")
    insert(id=2, parent_id=1, title="a")
    assert client.post("/api/milestones/1/points/reset").json == {"balance": 0, "reset": 0}
    assert client.get("/api/milestones/1/points").json["history"] == []
    assert client.post("/api/milestones/2/points/reset").status_code == 404


# Задача, закрытая до сброса, при открытии снова не уводит баланс в минус; закрытая после — списывается
def test_reopen_after_reset(client, insert):
    setup(client, insert)
    client.post("/api/milestones/1/points/reset")
    client.post("/api/tasks/2/reopen")
    assert client.get("/api/milestones/1/points").json["balance"] == 0
    client.post("/api/tasks/3/close")
    client.post("/api/tasks/3/reopen")
    assert client.get("/api/milestones/1/points").json["balance"] == 0
    client.post("/api/tasks/2/close")
    assert client.get("/api/milestones/1/points").json["balance"] == 5


# Старая база: CHECK без 'reset' — таблица points пересоздаётся, записи на месте
def test_migrate_points_reset(tmp_path):
    path = tmp_path / "old.db"
    create_app(path)
    db = sqlite3.connect(path)
    db.executescript("""
        PRAGMA user_version = 3;
        DROP TABLE points;
        CREATE TABLE points (id INTEGER PRIMARY KEY, milestone_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
            amount INTEGER NOT NULL, reason TEXT NOT NULL CHECK (reason IN ('task_done', 'task_reopened', 'reward')),
            task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL, reward_id INTEGER REFERENCES rewards(id) ON DELETE SET NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now')));
        INSERT INTO tasks (id, title) VALUES (1, 'M');
        INSERT INTO points (milestone_id, amount, reason) VALUES (1, 7, 'task_done');
    """)
    db.commit()
    db.close()
    client = create_app(path).test_client()
    assert client.post("/api/milestones/1/points/reset").json == {"balance": 0, "reset": 7}
    assert sqlite3.connect(path).execute("PRAGMA user_version").fetchone()[0] == 4
