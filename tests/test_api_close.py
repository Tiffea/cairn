from db import get_db


# Статус задачи прямо из базы
def status_of(app, task_id):
    with app.app_context():
        return get_db().execute("SELECT status FROM tasks WHERE id = ?", (task_id,)).fetchone()[0]


# Закрытие листа: статус, дата, процент родителя
def test_close_leaf(client, insert):
    insert(id=1, title="Мега")
    insert(id=2, parent_id=1, title="a", story_points=3)
    insert(id=3, parent_id=1, title="b", story_points=5)
    task = client.post("/api/tasks/2/close").json
    assert task["status"] == "done"
    assert task["done_at"]
    assert client.get("/api/tasks/1/tree").json["percent"] == 37.5  # 3 из 3 + 5


# Вес по факту при закрытии меняет процент
def test_close_with_actual_points(client, insert):
    insert(id=1, title="Мега")
    insert(id=2, parent_id=1, title="a", story_points=3)
    insert(id=3, parent_id=1, title="b", story_points=5)
    task = client.post("/api/tasks/2/close", json={"actual_points": 5}).json
    assert task["actual_points"] == 5
    assert client.get("/api/tasks/1/tree").json["percent"] == 50


# Родитель с открытыми детьми: 409 и число открытых, ничего не меняется
def test_parent_blocked_by_open_children(app, client, insert):
    insert(id=1, title="Проект")
    insert(id=2, parent_id=1, title="a", status="done")
    insert(id=3, parent_id=1, title="Подпроект")
    insert(id=4, parent_id=3, title="b")
    resp = client.post("/api/tasks/1/close")
    assert resp.status_code == 409
    assert resp.json["open_descendants"] == 2
    assert status_of(app, 1) == "open"


# Родитель, у которого всё внутри закрыто, закрывается обычным способом
def test_parent_all_done(client, insert):
    insert(id=1, title="Проект")
    insert(id=2, parent_id=1, title="a", status="done")
    assert client.post("/api/tasks/1/close").json["status"] == "done"


# force закрывает узел и всех открытых потомков, соседей не трогает
def test_force_closes_branch(app, client, insert):
    insert(id=1, title="Мега")
    insert(id=2, parent_id=1, title="Проект")
    insert(id=3, parent_id=2, title="a")
    insert(id=4, parent_id=2, title="Подпроект")
    insert(id=5, parent_id=4, title="b")
    insert(id=6, parent_id=1, title="Соседний")
    resp = client.post("/api/tasks/2/close", json={"force": True})
    assert resp.status_code == 200
    assert [status_of(app, i) for i in (2, 3, 4, 5)] == ["done"] * 4
    assert status_of(app, 1) == "open"
    assert status_of(app, 6) == "open"


# Ошибки: нет задачи, уже закрыта, вес у родителя, вес вне шкалы
def test_close_errors(client, insert):
    insert(id=1, title="Проект")
    insert(id=2, parent_id=1, title="a")
    insert(id=3, title="закрытая", status="done")
    assert client.post("/api/tasks/999/close").status_code == 404
    assert client.post("/api/tasks/3/close").status_code == 400
    assert client.post("/api/tasks/1/close", json={"actual_points": 3, "force": True}).status_code == 400
    assert client.post("/api/tasks/2/close", json={"actual_points": 6}).status_code == 400
