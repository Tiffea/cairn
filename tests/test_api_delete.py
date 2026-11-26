# Удаление ветки: число удалённых, соседи и родитель остаются
def test_delete_branch(client, insert):
    insert(id=1, title="Мега")
    insert(id=2, parent_id=1, title="Проект")
    insert(id=3, parent_id=2, title="a", story_points=3)
    insert(id=4, parent_id=2, title="Подпроект")
    insert(id=5, parent_id=4, title="b", story_points=5)
    insert(id=6, parent_id=1, title="Соседний", story_points=2)
    assert client.delete("/api/tasks/2").json == {"deleted": 4}
    for task_id in (2, 3, 4, 5):
        assert client.get(f"/api/tasks/{task_id}/tree").status_code == 404
    tree = client.get("/api/tasks/1/tree").json
    assert [c["title"] for c in tree["children"]] == ["Соседний"]
    assert tree["weight"] == 2


# Удаление milestone убирает его из списка
def test_delete_megaproject(client, insert):
    insert(id=1, title="Мега")
    insert(id=2, parent_id=1, title="a")
    assert client.delete("/api/tasks/1").json == {"deleted": 2}
    assert client.get("/api/milestones").json == []


# Нет задачи — 404
def test_delete_not_found(client):
    assert client.delete("/api/tasks/999").status_code == 404
