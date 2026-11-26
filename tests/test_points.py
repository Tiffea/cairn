# Баланс копилки milestone из списка milestones
def balance(client, milestone_id):
    return next(m["points"] for m in client.get("/api/milestones").json if m["id"] == milestone_id)


# Дерево: milestone 1 → проект 2 → листья 3 (3 SP) и 4 (5 SP); отдельный milestone 10 → лист 11 (8 SP)
def setup(insert):
    insert(id=1, title="M1")
    insert(id=2, parent_id=1, title="Проект")
    insert(id=3, parent_id=2, title="a", story_points=3)
    insert(id=4, parent_id=2, title="b", story_points=5)
    insert(id=10, title="M2")
    insert(id=11, parent_id=10, title="c", story_points=8)


# Пустая копилка — 0
def test_empty_balance(client, insert):
    setup(insert)
    assert balance(client, 1) == 0


# Закрытие листа кладёт вес в копилку его milestone, у других не меняется
def test_close_leaf_credits_own_milestone(client, insert):
    setup(insert)
    client.post("/api/tasks/3/close")
    assert balance(client, 1) == 3
    assert balance(client, 10) == 0


# Вес по факту при закрытии — столько и начисляется
def test_actual_points_credited(client, insert):
    setup(insert)
    client.post("/api/tasks/3/close", json={"actual_points": 8})
    assert balance(client, 1) == 8


# Родитель баллов не даёт; принудительное закрытие начисляет за каждый открытый лист
def test_parent_gives_nothing_force_credits_leaves(client, insert):
    setup(insert)
    client.post("/api/tasks/3/close")
    client.post("/api/tasks/2/close", json={"force": True})
    assert balance(client, 1) == 8


# Повторное открытие списывает начисленное, повторное закрытие начисляет снова
def test_reopen_refunds(client, insert):
    setup(insert)
    client.post("/api/tasks/3/close")
    client.post("/api/tasks/3/reopen")
    assert balance(client, 1) == 0
    client.post("/api/tasks/3/close")
    assert balance(client, 1) == 3


# Открытие родителя не списывает баллы его закрытых детей
def test_reopen_parent_keeps_children_points(client, insert):
    setup(insert)
    client.post("/api/tasks/2/close", json={"force": True})
    client.post("/api/tasks/2/reopen")
    assert balance(client, 1) == 8


# Закрытый лист получил подзадачу: он открылся и баллы за него списались — нет двойного счёта
def test_new_child_refunds_former_leaf(client, insert):
    setup(insert)
    client.post("/api/tasks/3/close")
    client.post("/api/tasks", json={"title": "часть a", "parent_id": 3, "story_points": 2})
    assert balance(client, 1) == 0


# Удаление закрытой задачи баллы не трогает
def test_delete_keeps_points(client, insert):
    setup(insert)
    client.post("/api/tasks/3/close")
    client.delete("/api/tasks/3")
    assert balance(client, 1) == 3


# Задача на 0 SP закрывается без начисления
def test_zero_weight_gives_nothing(client, insert):
    setup(insert)
    insert(id=5, parent_id=2, title="заготовка")
    client.post("/api/tasks/5/close")
    assert balance(client, 1) == 0
