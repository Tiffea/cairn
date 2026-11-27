# Сервер отвечает
def test_health(client):
    assert client.get("/api/health").json == {"status": "ok"}


# Пустая база — пустой список milestones
def test_milestones_empty(client):
    assert client.get("/api/milestones").json == []


# Каждый milestone со своим процентом, без детей
def test_milestones_with_percent(client, insert):
    insert(id=1, title="Мега A")
    insert(id=2, parent_id=1, title="a", story_points=3, status="done")
    insert(id=3, parent_id=1, title="b", story_points=5)
    insert(id=10, title="Мега B")
    data = client.get("/api/milestones").json
    assert [p["title"] for p in data] == ["Мега A", "Мега B"]
    assert data[0]["percent"] == 37.5
    assert data[1]["percent"] is None
    assert "children" not in data[0]


# Дерево milestone со вложенными детьми
def test_tree_of_megaproject(client, insert):
    insert(id=1, title="Мега")
    insert(id=2, parent_id=1, title="Проект")
    insert(id=3, parent_id=2, title="Задача", story_points=2, status="done")
    tree = client.get("/api/tasks/1/tree").json
    assert tree["percent"] == 100
    assert tree["children"][0]["children"][0]["title"] == "Задача"


# Дерево от середины: только эта ветка, без соседей
def test_tree_of_inner_node(client, insert):
    insert(id=1, title="Мега")
    insert(id=2, parent_id=1, title="Проект A")
    insert(id=3, parent_id=2, title="a", story_points=5)
    insert(id=4, parent_id=1, title="Проект B")
    insert(id=5, parent_id=4, title="b", story_points=4, status="done")
    tree = client.get("/api/tasks/2/tree").json
    assert tree["title"] == "Проект A"
    assert tree["weight"] == 5
    assert tree["percent"] == 0


# Несуществующий узел — 404
def test_tree_not_found(client):
    assert client.get("/api/tasks/999/tree").status_code == 404
