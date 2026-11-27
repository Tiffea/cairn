import io


# Бэкап — файл SQLite с именем cairn-<дата>.db
def test_download(client):
    client.post("/api/tasks", json={"title": "M"})
    resp = client.get("/api/backup")
    assert resp.status_code == 200
    assert resp.data.startswith(b"SQLite format 3\x00")
    assert "cairn-" in resp.headers["Content-Disposition"]


# Скачал → удалил всё → восстановил: данные вернулись, рядом осталась копия базы до восстановления
def test_restore_roundtrip(client, tmp_path):
    m = client.post("/api/tasks", json={"title": "M"}).json
    client.post("/api/tasks", json={"title": "a", "parent_id": m["id"], "story_points": 3})
    backup = client.get("/api/backup").data
    client.post("/api/reset", json={"confirm": "удалить"})
    assert client.get("/api/milestones").json == []

    resp = client.post("/api/restore", data={"file": (io.BytesIO(backup), "b.db")},
                       content_type="multipart/form-data")
    assert resp.status_code == 200
    assert resp.json["restored"]["tasks"] == 2
    assert client.get("/api/milestones").json[0]["title"] == "M"
    assert list(tmp_path.glob("test.db.before-restore-*"))


# Не база, не Cairn, нет файла — 400, текущие данные не тронуты
def test_restore_rejects(client, tmp_path):
    client.post("/api/tasks", json={"title": "M"})
    bad = client.post("/api/restore", data={"file": (io.BytesIO(b"hello"), "x.db")},
                      content_type="multipart/form-data")
    assert bad.status_code == 400
    import sqlite3
    other = tmp_path / "other.db"
    conn = sqlite3.connect(other)
    conn.execute("CREATE TABLE notes (id INTEGER)")
    conn.commit()
    conn.close()
    foreign = client.post("/api/restore", data={"file": (io.BytesIO(other.read_bytes()), "o.db")},
                          content_type="multipart/form-data")
    assert foreign.status_code == 400 and "Cairn" in foreign.json["error"]
    assert client.post("/api/restore").status_code == 400
    assert client.get("/api/milestones").json[0]["title"] == "M"
