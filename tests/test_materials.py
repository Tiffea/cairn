import io


def setup(client):
    m = client.post("/api/tasks", json={"title": "M"}).json["id"]
    other = client.post("/api/tasks", json={"title": "M2"}).json["id"]
    return m, other


def add(client, m, **body):
    return client.post(f"/api/milestones/{m}/materials", json=body)


# Папки и ссылки: дерево по parent_id; у ссылки без названия название — сам адрес
def test_folders_and_links(client):
    m, _ = setup(client)
    folder = add(client, m, kind="folder", title="Курсы").json
    sub = add(client, m, kind="folder", title="Kubernetes", parent_id=folder["id"]).json
    link = add(client, m, kind="link", url="https://killer.sh", parent_id=sub["id"], note="симулятор", tags="cka").json
    bare = add(client, m, kind="link", url="https://kubernetes.io").json
    assert (link["title"], link["parent_id"], link["note"]) == ("https://killer.sh", sub["id"], "симулятор")
    assert bare["title"] == "https://kubernetes.io"
    items = client.get(f"/api/milestones/{m}/materials").json
    assert {(i["title"], i["parent_id"]) for i in items} == {
        ("Курсы", None), ("Kubernetes", folder["id"]), ("https://killer.sh", sub["id"]), ("https://kubernetes.io", None)}


# Ошибки: без url у ссылки, неверный kind, родитель — не папка или из другого milestone
def test_create_errors(client):
    m, other = setup(client)
    link = add(client, m, kind="link", url="https://a.b").json
    foreign = add(client, other, kind="folder", title="X").json
    assert add(client, m, kind="link", title="x").status_code == 400
    assert add(client, m, kind="file", title="x").status_code == 400
    assert add(client, m, kind="folder", title="y", parent_id=link["id"]).status_code == 400
    assert add(client, m, kind="folder", title="y", parent_id=foreign["id"]).status_code == 400
    assert client.get("/api/milestones/999/materials").status_code == 404


# Файлы: загрузка нескольких, открытие с исходным именем и типом, удаление папки стирает файл с диска
def test_files(client, tmp_path):
    m, _ = setup(client)
    folder = add(client, m, kind="folder", title="Фото").json
    resp = client.post(f"/api/milestones/{m}/materials/upload", content_type="multipart/form-data",
                       data={"parent_id": str(folder["id"]),
                             "files": [(io.BytesIO(b"\x89PNG fake"), "схема.png"), (io.BytesIO(b"%PDF"), "doc.pdf")]})
    assert resp.status_code == 201
    png, pdf = resp.json
    assert (png["title"], png["mime"], png["size"], png["parent_id"]) == ("схема.png", "image/png", 9, folder["id"])
    opened = client.get(f"/api/materials/{png['id']}/file")
    assert opened.data == b"\x89PNG fake" and opened.mimetype == "image/png"
    assert len(list((tmp_path / "files").iterdir())) == 2
    assert client.delete(f"/api/materials/{folder['id']}").json["deleted"] == 3
    assert list((tmp_path / "files").iterdir()) == []
    assert client.get(f"/api/materials/{png['id']}/file").status_code == 404


# Изменить и перенести; в себя — нельзя
def test_update_and_move(client):
    m, _ = setup(client)
    a = add(client, m, kind="folder", title="A").json
    b = add(client, m, kind="folder", title="B", parent_id=a["id"]).json
    link = add(client, m, kind="link", url="https://x.y").json
    moved = client.patch(f"/api/materials/{link['id']}",
                         json={"title": "Икс", "note": "", "tags": "dev", "parent_id": b["id"]}).json
    assert (moved["title"], moved["note"], moved["tags"], moved["parent_id"]) == ("Икс", None, "dev", b["id"])
    assert client.patch(f"/api/materials/{a['id']}", json={"parent_id": b["id"]}).status_code == 400
    assert client.patch(f"/api/materials/{a['id']}", json={"title": " "}).status_code == 400


# Удалили milestone — материалы ушли вместе с ним
def test_milestone_delete_cascades(client):
    m, _ = setup(client)
    add(client, m, kind="folder", title="A")
    client.delete(f"/api/tasks/{m}")
    assert client.get(f"/api/milestones/{m}/materials").status_code == 404
