# Срок: сохраняется при создании, меняется и снимается; неверная дата — 400
def test_due_date(client):
    task = client.post("/api/tasks", json={"title": "x", "due_date": "2026-12-05"}).json
    assert task["due_date"] == "2026-12-05"
    assert client.patch(f"/api/tasks/{task['id']}", json={"due_date": "2027-01-10"}).json["due_date"] == "2027-01-10"
    assert client.patch(f"/api/tasks/{task['id']}", json={"due_date": None}).json["due_date"] is None
    assert client.post("/api/tasks", json={"title": "y", "due_date": "05.12.2026"}).status_code == 400
    assert client.post("/api/tasks", json={"title": "y", "due_date": 5}).status_code == 400
    assert client.get(f"/api/tasks/{task['id']}/tree").json["due_date"] is None
