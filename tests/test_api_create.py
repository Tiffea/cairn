from db import get_db


# Статус задачи прямо из базы
def status_of(app, task_id):
    with app.app_context():
        return get_db().execute("SELECT status FROM tasks WHERE id = ?", (task_id,)).fetchone()[0]


# Milestone: без родителя, значения по умолчанию из схемы
def test_create_megaproject(client):
    resp = client.post("/api/tasks", json={"title": "Мега"})
    assert resp.status_code == 201
    task = resp.json
    assert task["parent_id"] is None
    assert task["story_points"] == 0
    assert task["status"] == "open"
    assert task["created_at"]


# Дочерняя задача попадает в дерево родителя
def test_create_child(client):
    mega = client.post("/api/tasks", json={"title": "Мега"}).json
    client.post("/api/tasks", json={"title": "a", "parent_id": mega["id"], "story_points": 5})
    tree = client.get(f"/api/tasks/{mega['id']}/tree").json
    assert tree["children"][0]["title"] == "a"
    assert tree["weight"] == 5


# Новые задачи встают в конец среди соседей
def test_position_appends(client):
    mega = client.post("/api/tasks", json={"title": "Мега"}).json
    a = client.post("/api/tasks", json={"title": "a", "parent_id": mega["id"]}).json
    b = client.post("/api/tasks", json={"title": "b", "parent_id": mega["id"]}).json
    assert (a["position"], b["position"]) == (0, 1)


# Ошибки ввода — 400 с текстом
def test_validation(client):
    assert client.post("/api/tasks", data="не json").status_code == 400
    assert client.post("/api/tasks", json={"title": "  "}).status_code == 400
    assert client.post("/api/tasks", json={"title": "x", "story_points": 4}).status_code == 400
    assert client.post("/api/tasks", json={"title": "x", "story_points": True}).status_code == 400
    resp = client.post("/api/tasks", json={"title": "x", "parent_id": 999})
    assert resp.status_code == 400
    assert resp.json["error"] == "родитель не найден"


# Задача в закрытой ветке открывает всех закрытых предков
def test_reopens_closed_ancestors(app, client, insert):
    insert(id=1, title="Мега", status="done")
    insert(id=2, parent_id=1, title="Проект", status="done")
    insert(id=3, parent_id=2, title="Подпроект", status="done")
    insert(id=4, parent_id=3, title="a", story_points=5, status="done")
    insert(id=5, parent_id=1, title="Соседний", status="done")
    client.post("/api/tasks", json={"title": "новая", "parent_id": 3, "story_points": 5})
    assert [status_of(app, i) for i in (1, 2, 3)] == ["open"] * 3
    assert status_of(app, 4) == "done"
    assert status_of(app, 5) == "done"
    assert client.get("/api/tasks/3/tree").json["percent"] == 50


# «Когда считается сделанной» и приоритет сохраняются; по умолчанию — пусто и 0
def test_criteria_and_priority(client):
    plain = client.post("/api/tasks", json={"title": "x"}).json
    assert (plain["done_criteria"], plain["priority"]) == (None, 0)
    task = client.post("/api/tasks", json={"title": "Linux", "done_criteria": "отвечаю на 30 вопросов",
                                           "priority": True}).json
    assert (task["done_criteria"], task["priority"]) == ("отвечаю на 30 вопросов", 1)
    assert client.post("/api/tasks", json={"title": "x", "priority": 1}).status_code == 400
    assert client.post("/api/tasks", json={"title": "x", "done_criteria": 5}).status_code == 400
    changed = client.patch(f"/api/tasks/{task['id']}", json={"priority": False, "done_criteria": None}).json
    assert (changed["done_criteria"], changed["priority"]) == (None, 0)
