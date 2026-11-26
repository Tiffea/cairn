from db import get_db


# Статус задачи прямо из базы
def status_of(app, task_id):
    with app.app_context():
        return get_db().execute("SELECT status FROM tasks WHERE id = ?", (task_id,)).fetchone()[0]


# Меняются только присланные поля; описание — markdown-текст как есть
def test_patch_fields(client, insert):
    insert(id=1, title="старое", description="было", story_points=3)
    md = "# План\n- [ ] прочитать\n- [x] купить"
    task = client.patch("/api/tasks/1", json={"title": " новое ", "description": md}).json
    assert task["title"] == "новое"
    assert task["description"] == md
    assert task["story_points"] == 3


# Вес: оценка, поправка по факту и её сброс через null
def test_patch_points(client, insert):
    insert(id=1, title="Мега")
    insert(id=2, parent_id=1, title="a", story_points=3)
    client.patch("/api/tasks/2", json={"story_points": 8, "actual_points": 5})
    assert client.get("/api/tasks/1/tree").json["weight"] == 5
    client.patch("/api/tasks/2", json={"actual_points": None})
    assert client.get("/api/tasks/1/tree").json["weight"] == 8


# Ошибки изменения
def test_patch_errors(client, insert):
    insert(id=1, title="Проект")
    insert(id=2, parent_id=1, title="a")
    assert client.patch("/api/tasks/999", json={"title": "x"}).status_code == 404
    assert client.patch("/api/tasks/2", json={}).status_code == 400
    assert client.patch("/api/tasks/2", json={"status": "done"}).status_code == 400
    assert client.patch("/api/tasks/2", json={"title": ""}).status_code == 400
    assert client.patch("/api/tasks/2", json={"story_points": 4}).status_code == 400
    assert client.patch("/api/tasks/1", json={"actual_points": 3}).status_code == 400


# Перенос ветки к другому родителю: веса пересчитываются, в конец среди соседей
def test_move(client, insert):
    insert(id=1, title="Мега")
    insert(id=2, parent_id=1, title="A")
    insert(id=3, parent_id=1, title="B")
    insert(id=4, parent_id=3, title="b0", position=0)
    insert(id=5, parent_id=2, title="a", story_points=5)
    insert(id=6, parent_id=5, title="a1", story_points=3)
    task = client.post("/api/tasks/5/move", json={"parent_id": 3}).json
    assert task["parent_id"] == 3
    assert task["position"] == 1
    assert client.get("/api/tasks/3/tree").json["weight"] == 4  # a1 (3) + b0 без оценки (1)
    assert client.get("/api/tasks/2/tree").json["weight"] == 1  # A стал листом без оценки


# Перенос в корень делает задачу milestone
def test_move_to_root(client, insert):
    insert(id=1, title="Мега")
    insert(id=2, parent_id=1, title="A")
    client.post("/api/tasks/2/move", json={"parent_id": None})
    assert {p["title"] for p in client.get("/api/milestones").json} == {"Мега", "A"}


# Открытая ветка в закрытом родителе открывает его; закрытая — нет
def test_move_reopens_only_for_open_branch(app, client, insert):
    insert(id=1, title="Закрытый", status="done")
    insert(id=2, title="открытая")
    insert(id=3, title="закрытая", status="done")
    client.post("/api/tasks/3/move", json={"parent_id": 1})
    assert status_of(app, 1) == "done"
    client.post("/api/tasks/2/move", json={"parent_id": 1})
    assert status_of(app, 1) == "open"


# Ошибки переноса: нет задачи/родителя, перенос в себя или в потомка
def test_move_errors(client, insert):
    insert(id=1, title="A")
    insert(id=2, parent_id=1, title="B")
    assert client.post("/api/tasks/999/move", json={"parent_id": None}).status_code == 404
    assert client.post("/api/tasks/1/move", json={}).status_code == 400
    assert client.post("/api/tasks/1/move", json={"parent_id": 999}).status_code == 400
    assert client.post("/api/tasks/1/move", json={"parent_id": 1}).status_code == 400
    assert client.post("/api/tasks/1/move", json={"parent_id": 2}).status_code == 400
