from db import get_db


# Статус задачи прямо из базы
def status_of(app, task_id):
    with app.app_context():
        return get_db().execute("SELECT status FROM tasks WHERE id = ?", (task_id,)).fetchone()[0]


# Открытие листа: статус, пустая дата, процент падает
def test_reopen_leaf(client, insert):
    insert(id=1, title="Мега")
    insert(id=2, parent_id=1, title="a", story_points=3, status="done", done_at="2026-11-26 10:00:00")
    task = client.post("/api/tasks/2/reopen").json
    assert task["status"] == "open"
    assert task["done_at"] is None
    assert client.get("/api/tasks/1/tree").json["percent"] == 0


# Открываются закрытые предки, закрытые потомки и соседи не трогаются
def test_reopen_chain(app, client, insert):
    insert(id=1, title="Мега", status="done")
    insert(id=2, parent_id=1, title="Проект", status="done")
    insert(id=3, parent_id=2, title="Подпроект", status="done")
    insert(id=4, parent_id=3, title="a", status="done")
    insert(id=5, parent_id=1, title="Соседний", status="done")
    client.post("/api/tasks/2/reopen")
    assert [status_of(app, i) for i in (1, 2)] == ["open", "open"]
    assert [status_of(app, i) for i in (3, 4, 5)] == ["done"] * 3


# Ошибки: нет задачи, уже открыта
def test_reopen_errors(client, insert):
    insert(id=1, title="a")
    assert client.post("/api/tasks/999/reopen").status_code == 404
    assert client.post("/api/tasks/1/reopen").status_code == 400
