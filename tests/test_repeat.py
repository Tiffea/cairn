# milestone 1 → мультизадача 2 (4 SP, 5 повторов) и обычная 3 (4 SP)
def setup(client, insert):
    insert(id=1, title="M")
    client.post("/api/tasks", json={"title": "Мок-интервью", "parent_id": 1, "story_points": 4, "repeat_target": 5})
    insert(id=3, parent_id=1, title="b", story_points=4)


# Каждый повтор частично двигает процент родителя: 3/5 от 4 из 8 — 30%
def test_partial_progress(client, insert):
    setup(client, insert)
    for _ in range(3):
        task = client.post("/api/tasks/2/repeat").json
    assert (task["repeat_done"], task["status"]) == (3, "open")
    assert client.get("/api/tasks/1/tree").json["percent"] == 30


# Последний повтор закрывает задачу и кладёт баллы; раньше баллов нет
def test_last_repeat_closes_and_credits(client, insert):
    setup(client, insert)
    for _ in range(4):
        client.post("/api/tasks/2/repeat")
    assert client.get("/api/milestones").json[0]["points"] == 0
    task = client.post("/api/tasks/2/repeat").json
    assert (task["repeat_done"], task["status"]) == (5, "done")
    assert client.get("/api/milestones").json[0]["points"] == 4


# −1 у закрытой — снова открыта, 4/5, баллы списаны; ниже нуля не уходит
def test_minus_reopens_and_floors(client, insert):
    setup(client, insert)
    for _ in range(5):
        client.post("/api/tasks/2/repeat")
    task = client.post("/api/tasks/2/repeat", json={"delta": -1}).json
    assert (task["repeat_done"], task["status"]) == (4, "open")
    assert client.get("/api/milestones").json[0]["points"] == 0
    for _ in range(6):
        task = client.post("/api/tasks/2/repeat", json={"delta": -1}).json
    assert task["repeat_done"] == 0


# Ошибки: обычная задача, неверный delta, неверное число повторов
def test_repeat_errors(client, insert):
    setup(client, insert)
    assert client.post("/api/tasks/3/repeat").status_code == 400
    assert client.post("/api/tasks/2/repeat", json={"delta": 2}).status_code == 400
    assert client.post("/api/tasks", json={"title": "x", "parent_id": 1, "repeat_target": 1}).status_code == 400
    assert client.patch("/api/tasks/3", json={"repeat_target": 3}).json["repeat_target"] == 3
