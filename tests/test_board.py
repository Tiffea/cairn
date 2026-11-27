# milestone 1 → проект 2 → листья 3 (со сроком, 3 SP) и 4 (без срока); milestone 10 → лист 11 (со сроком)
def setup(client, insert):
    insert(id=1, title="M")
    insert(id=2, parent_id=1, title="Проект")
    insert(id=3, parent_id=2, title="a", story_points=3, due_date="2026-12-01")
    insert(id=4, parent_id=2, title="b", story_points=2)
    insert(id=10, title="M2")
    insert(id=11, parent_id=10, title="c", story_points=1, due_date="2026-12-01")
    return {c["title"]: c["id"] for c in client.get("/api/milestones/1/board").json["columns"]}


def card_titles(board):
    return {c["title"]: [t["title"] for t in c["tasks"]] for c in board["columns"]}


# Новая доска — колонки по умолчанию, «Готово» отмечена как колонка выполненных
def test_default_columns(client, insert):
    setup(client, insert)
    columns = client.get("/api/milestones/1/board").json["columns"]
    assert [(c["title"], c["is_done"], c["role"]) for c in columns] == [
        ("Сегодня", False, None), ("Подзадачи", False, "children"), ("Тема", False, "topic"), ("Готово", True, None)]


# Взять на доску: карточка с путём; без срока — 400 need_due; родитель и чужой milestone — 400
def test_put_rules(client, insert):
    cols = setup(client, insert)
    board = client.post("/api/tasks/3/board", json={"column_id": cols["Сегодня"]}).json
    card = board["columns"][0]["tasks"][0]
    assert (card["title"], card["path"]) == ("a", ["Проект"])
    resp = client.post("/api/tasks/4/board", json={"column_id": cols["Сегодня"]})
    assert resp.status_code == 400 and resp.json["need_due"]
    assert client.post("/api/tasks/2/board", json={"column_id": cols["Сегодня"]}).status_code == 400
    assert client.post("/api/tasks/11/board", json={"column_id": cols["Сегодня"]}).status_code == 400


# Лимит колонки: сверх него — 409, перестановка внутри той же колонки разрешена
def test_wip_limit(client, insert):
    cols = setup(client, insert)
    client.patch(f"/api/columns/{cols['Сегодня']}", json={"wip_limit": 1})
    client.patch("/api/tasks/4", json={"due_date": "2026-12-02"})
    client.post("/api/tasks/3/board", json={"column_id": cols["Сегодня"]})
    resp = client.post("/api/tasks/4/board", json={"column_id": cols["Сегодня"]})
    assert resp.status_code == 409 and resp.json["limit"]
    assert client.post("/api/tasks/3/board", json={"column_id": cols["Сегодня"], "index": 0}).status_code == 200


# В «Готово» — задача закрыта и баллы в копилке; обратно — открыта, баллы списаны
def test_done_column_closes_and_reopens(client, insert):
    cols = setup(client, insert)
    client.post("/api/tasks/3/board", json={"column_id": cols["Готово"]})
    assert client.get("/api/milestones/1/points").json["balance"] == 3
    board = client.post("/api/tasks/3/board", json={"column_id": cols["Подзадачи"]}).json
    assert card_titles(board)["Подзадачи"] == ["a"]
    assert client.get("/api/milestones/1/points").json["balance"] == 0
    assert client.get("/api/tasks/3/tree").json["status"] == "open"


# Закрыл в списке — карточка уехала в «Готово»; открыл снова — вернулась в первую рабочую колонку
def test_close_and_reopen_sync(client, insert):
    cols = setup(client, insert)
    client.post("/api/tasks/3/board", json={"column_id": cols["Подзадачи"]})
    client.post("/api/tasks/3/close")
    assert card_titles(client.get("/api/milestones/1/board").json)["Готово"] == ["a"]
    client.post("/api/tasks/3/reopen")
    assert card_titles(client.get("/api/milestones/1/board").json)["Сегодня"] == ["a"]


# Порядок карточек: index ставит на нужное место
def test_card_order(client, insert):
    cols = setup(client, insert)
    client.patch("/api/tasks/4", json={"due_date": "2026-12-02"})
    client.post("/api/tasks/3/board", json={"column_id": cols["Сегодня"]})
    board = client.post("/api/tasks/4/board", json={"column_id": cols["Сегодня"], "index": 0}).json
    assert card_titles(board)["Сегодня"] == ["b", "a"]


# Колонки: создать, переименовать, сделать «готово» (у старой снимается), переставить, удалить
def test_columns_crud(client, insert):
    cols = setup(client, insert)
    new = client.post("/api/milestones/1/columns", json={"title": "Ждёт"}).json
    client.patch(f"/api/columns/{new['id']}", json={"title": "Ждёт ответа", "is_done": True})
    columns = client.get("/api/milestones/1/board").json["columns"]
    assert [c["title"] for c in columns if c["is_done"]] == ["Ждёт ответа"]
    ids = [c["id"] for c in columns][::-1]
    order = client.post("/api/milestones/1/columns/order", json={"ids": ids}).json
    assert [c["id"] for c in order["columns"]] == ids
    client.post("/api/tasks/3/board", json={"column_id": cols["Сегодня"]})
    assert client.delete(f"/api/columns/{cols['Сегодня']}").status_code == 204
    assert client.get("/api/tasks/3/tree").json["board_column_id"] is None
    assert client.post("/api/milestones/1/columns", json={"title": " "}).status_code == 400
    assert client.patch(f"/api/columns/{new['id']}", json={"wip_limit": 0}).status_code == 400


# Карточка уходит с доски: перенос в другой milestone, снятие вручную
def test_leaves_board(client, insert):
    cols = setup(client, insert)
    client.patch("/api/tasks/4", json={"due_date": "2026-12-02"})
    client.post("/api/tasks/4/board", json={"column_id": cols["Сегодня"]})
    client.post("/api/tasks/4/move", json={"parent_id": 10})
    assert client.get("/api/tasks/4/tree").json["board_column_id"] is None
    client.post("/api/tasks/11/board", json={"column_id": client.get("/api/milestones/10/board").json["columns"][0]["id"]})
    assert client.delete("/api/tasks/11/board").status_code == 204
    assert client.get("/api/tasks/11/tree").json["board_column_id"] is None


# Тема: задача с подзадачами встаёт в «Тему», подзадачи — в «Подзадачи» (срок темы им не передаётся)
def test_topic_with_children(client, insert):
    cols = setup(client, insert)
    client.patch("/api/tasks/2", json={"due_date": "2026-12-10"})
    board = client.post("/api/tasks/2/board", json={"column_id": cols["Сегодня"]}).json
    assert card_titles(board)["Тема"] == ["Проект"]
    assert card_titles(board)["Подзадачи"] == ["a", "b"]
    topic = board["columns"][2]["tasks"][0]
    assert (topic["children"], topic["children_done"]) == (2, 0)
    assert client.get("/api/tasks/4/tree").json["due_date"] is None  # срок темы подзадачам не передаётся
    assert client.get("/api/tasks/3/tree").json["due_date"] == "2026-12-01"


# Внуки запрещают взять задачу; без колонки тем — понятная ошибка; лимит подзадач — 409
def test_topic_rules(client, insert):
    cols = setup(client, insert)
    insert(id=5, parent_id=3, title="внук")
    client.patch("/api/tasks/2", json={"due_date": "2026-12-10"})
    assert client.post("/api/tasks/2/board", json={"column_id": cols["Тема"]}).status_code == 400
    client.delete("/api/tasks/5")
    client.patch(f"/api/columns/{cols['Подзадачи']}", json={"wip_limit": 1})
    assert client.post("/api/tasks/2/board", json={"column_id": cols["Тема"]}).status_code == 409
    client.patch(f"/api/columns/{cols['Тема']}", json={"role": None})
    resp = client.post("/api/tasks/2/board", json={"column_id": cols["Тема"]})
    assert resp.status_code == 400 and "колонка тем" in resp.json["error"]


# Роль колонки у доски одна: назначил другой колонке — у прежней снялась
def test_role_unique(client, insert):
    cols = setup(client, insert)
    client.patch(f"/api/columns/{cols['Сегодня']}", json={"role": "topic"})
    roles = {c["title"]: c["role"] for c in client.get("/api/milestones/1/board").json["columns"]}
    assert (roles["Сегодня"], roles["Тема"]) == ("topic", None)
    assert client.patch(f"/api/columns/{cols['Сегодня']}", json={"role": "x"}).status_code == 400


# Закрытую задачу можно взять обратно — она открывается
def test_take_closed_reopens(client, insert):
    cols = setup(client, insert)
    client.post("/api/tasks/3/close")
    client.post("/api/tasks/3/board", json={"column_id": cols["Сегодня"]})
    assert client.get("/api/tasks/3/tree").json["status"] == "open"


# Тема в «Готово» — закрывается вся ветка, подзадачи едут туда же
def test_topic_to_done(client, insert):
    cols = setup(client, insert)
    client.patch("/api/tasks/2", json={"due_date": "2026-12-10"})
    client.post("/api/tasks/2/board", json={"column_id": cols["Тема"]})
    board = client.post("/api/tasks/2/board", json={"column_id": cols["Готово"]}).json
    assert sorted(card_titles(board)["Готово"]) == ["a", "b", "Проект"]
    assert client.get("/api/milestones/1/points").json["balance"] == 5


# Новая подзадача у задачи на доске: задача — в «Тему», подзадача — в «Подзадачи» со сроком темы
def test_new_child_goes_to_week(client, insert):
    cols = setup(client, insert)
    client.post("/api/tasks/3/board", json={"column_id": cols["Сегодня"]})
    child = client.post("/api/tasks", json={"title": "шаг", "parent_id": 3}).json
    board = client.get("/api/milestones/1/board").json
    assert card_titles(board)["Тема"] == ["a"]
    assert card_titles(board)["Подзадачи"] == ["шаг"]
    assert client.get(f"/api/tasks/{child['id']}/tree").json["due_date"] is None
    client.post("/api/tasks/4/move", json={"parent_id": 3})
    assert card_titles(client.get("/api/milestones/1/board").json)["Подзадачи"] == ["шаг", "b"]


# Убрать тему с доски — уходят и её подзадачи, статусы не меняются
def test_remove_topic_with_children(client, insert):
    cols = setup(client, insert)
    client.patch("/api/tasks/2", json={"due_date": "2026-12-10"})
    client.post("/api/tasks/2/board", json={"column_id": cols["Тема"]})
    client.delete("/api/tasks/2/board")
    board = client.get("/api/milestones/1/board").json
    assert all(not c["tasks"] for c in board["columns"])
    assert client.get("/api/tasks/3/tree").json["status"] == "open"


# Подзадачи темы на доске переставляются между колонками без срока; самостоятельной задаче срок нужен
def test_children_move_without_due(client, insert):
    cols = setup(client, insert)
    client.patch("/api/tasks/2", json={"due_date": "2026-12-10"})
    client.post("/api/tasks/2/board", json={"column_id": cols["Тема"]})
    assert client.get("/api/tasks/4/tree").json["due_date"] is None
    resp = client.post("/api/tasks/4/board", json={"column_id": cols["Сегодня"]})
    assert resp.status_code == 200
    assert card_titles(resp.json)["Сегодня"] == ["b"]
    client.delete("/api/tasks/2/board")
    assert client.post("/api/tasks/4/board", json={"column_id": cols["Сегодня"]}).json["need_due"]
