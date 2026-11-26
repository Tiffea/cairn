# Без подтверждения ничего не удаляется
def test_reset_requires_confirm(client, insert):
    insert(id=1, title="M")
    assert client.post("/api/reset").status_code == 400
    assert client.post("/api/reset", json={"confirm": "да"}).status_code == 400
    assert len(client.get("/api/milestones").json) == 1


# С подтверждением удаляются задачи, награды и история баллов
def test_reset_deletes_everything(client, insert):
    insert(id=1, title="M")
    insert(id=2, parent_id=1, title="a", story_points=5)
    client.post("/api/tasks/2/close")
    client.post("/api/milestones/1/rewards", json={"title": "Кофе", "cost": 3})
    resp = client.post("/api/reset", json={"confirm": "удалить"})
    assert resp.json == {"deleted": {"tasks": 2, "rewards": 1, "points": 1}}
    assert client.get("/api/milestones").json == []
