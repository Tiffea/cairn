# milestone 1 → лист 2 (8 SP) и лист 3 (5 SP); лист 2 закрыт — в копилке 8
def setup(client, insert):
    insert(id=1, title="M")
    insert(id=2, parent_id=1, title="a", story_points=8)
    insert(id=3, parent_id=1, title="b", story_points=5)
    client.post("/api/tasks/2/close")


# Создать награду и увидеть её в списке; affordable — по текущему балансу
def test_create_and_list(client, insert):
    setup(client, insert)
    resp = client.post("/api/milestones/1/rewards", json={"title": " День отдыха ", "cost": 5})
    assert resp.status_code == 201
    assert resp.json["title"] == "День отдыха"
    client.post("/api/milestones/1/rewards", json={"title": "Игра", "cost": 20})
    rewards = client.get("/api/milestones/1/rewards").json
    assert [(r["title"], r["affordable"]) for r in rewards] == [("День отдыха", True), ("Игра", False)]


# Забрать: баллы списываются, награда многоразовая
def test_claim_repeatable(client, insert):
    setup(client, insert)
    reward = client.post("/api/milestones/1/rewards", json={"title": "Кофе", "cost": 3}).json
    assert client.post(f"/api/rewards/{reward['id']}/claim").json["balance"] == 5
    assert client.post(f"/api/rewards/{reward['id']}/claim").json["balance"] == 2


# Не хватает баллов — 409, баланс не меняется
def test_claim_not_enough(client, insert):
    setup(client, insert)
    reward = client.post("/api/milestones/1/rewards", json={"title": "Игра", "cost": 20}).json
    resp = client.post(f"/api/rewards/{reward['id']}/claim")
    assert resp.status_code == 409
    assert (resp.json["balance"], resp.json["cost"]) == (8, 20)
    assert client.get("/api/milestones/1/points").json["balance"] == 8


# История: новые сверху, с названиями задачи и награды
def test_history(client, insert):
    setup(client, insert)
    reward = client.post("/api/milestones/1/rewards", json={"title": "Кофе", "cost": 3}).json
    client.post(f"/api/rewards/{reward['id']}/claim")
    data = client.get("/api/milestones/1/points").json
    assert data["balance"] == 5
    assert [(h["amount"], h["reason"], h["task_title"], h["reward_title"]) for h in data["history"]] == [
        (-3, "reward", None, "Кофе"), (8, "task_done", "a", None)]


# Изменить и удалить награду; после удаления покупка в истории остаётся
def test_update_delete(client, insert):
    setup(client, insert)
    reward = client.post("/api/milestones/1/rewards", json={"title": "Кофе", "cost": 3}).json
    assert client.patch(f"/api/rewards/{reward['id']}", json={"cost": 4}).json["cost"] == 4
    client.post(f"/api/rewards/{reward['id']}/claim")
    assert client.delete(f"/api/rewards/{reward['id']}").json == {"deleted": 1}
    assert client.get("/api/milestones/1/rewards").json == []
    history = client.get("/api/milestones/1/points").json["history"]
    assert history[0]["amount"] == -4 and history[0]["reward_title"] is None


# Ошибки: не milestone, нет награды, плохие поля
def test_errors(client, insert):
    setup(client, insert)
    assert client.get("/api/milestones/2/rewards").status_code == 404
    assert client.get("/api/milestones/999/points").status_code == 404
    assert client.post("/api/rewards/999/claim").status_code == 404
    assert client.post("/api/milestones/1/rewards", json={"title": "x", "cost": 0}).status_code == 400
    assert client.post("/api/milestones/1/rewards", json={"title": "", "cost": 3}).status_code == 400
    assert client.post("/api/milestones/1/rewards", json={"title": "x", "cost": True}).status_code == 400
    reward = client.post("/api/milestones/1/rewards", json={"title": "x", "cost": 3}).json
    assert client.patch(f"/api/rewards/{reward['id']}", json={"milestone_id": 5}).status_code == 400
