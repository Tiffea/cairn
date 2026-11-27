import pytest

from progress import build_tree


# Строка задачи с разумными значениями по умолчанию
def task(id, parent_id=None, sp=0, actual=None, status="open", position=0):
    return {"id": id, "parent_id": parent_id, "title": f"t{id}", "description": None,
            "done_criteria": None, "priority": 0, "repeat_target": None, "repeat_done": 0, "due_date": None, "board_column_id": None,
            "story_points": sp, "actual_points": actual, "status": status,
            "position": position, "created_at": "2026-11-26 00:00:00", "done_at": None}


# Отдельный лист: открыт — 0%, закрыт — 100%
def test_leaf_open_and_done():
    assert build_tree([task(1, sp=3)], 1)["percent"] == 0
    assert build_tree([task(1, sp=3, status="done")], 1)["percent"] == 100


# Процент родителя взвешен по сторипоинтам: 3 из 8
def test_weighted_parent():
    tree = build_tree([task(1), task(2, 1, sp=3, status="done"), task(3, 1, sp=5)], 1)
    assert tree["weight"] == 8
    assert tree["percent"] == pytest.approx(37.5)


# actual_points заменяет оценку
def test_actual_points_override():
    tree = build_tree([task(1), task(2, 1, sp=3, actual=8, status="done"), task(3, 1, sp=8)], 1)
    assert tree["weight"] == 16
    assert tree["percent"] == 50


# Своя оценка родителя в расчёте не участвует
def test_parent_own_points_ignored():
    tree = build_tree([task(1, sp=13), task(2, 1, sp=2, status="done"), task(3, 1, sp=2)], 1)
    assert tree["weight"] == 4
    assert tree["percent"] == 50


# Нулевой вес: пустой milestone и заготовки на 0 дают None
def test_zero_weight_is_none():
    assert build_tree([task(1)], 1)["percent"] is None


# Неоценённые задачи (0 SP) считаются за 1: одна закрыта из двух — 50%
def test_unestimated_count_as_one():
    tree = build_tree([task(1), task(2, 1, status="done"), task(3, 1)], 1)
    assert tree["weight"] == 2
    assert tree["percent"] == 50


# Закрытая неоценённая задача двигает процент как задача на 1 очко
def test_zero_point_done_leaf_counts_as_one():
    tree = build_tree([task(1), task(2, 1, sp=5), task(3, 1, sp=0, status="done")], 1)
    assert tree["percent"] == pytest.approx(100 / 6)


# Процент складывается через все уровни: milestone → проект → подпроект → задача
def test_nested_levels():
    rows = [task(1), task(2, 1), task(3, 2), task(4, 3, sp=5, status="done"),
            task(5, 3, sp=5), task(6, 1, sp=8)]
    tree = build_tree(rows, 1)
    sub = tree["children"][0]["children"][0]
    assert sub["percent"] == 50
    assert tree["weight"] == 18
    assert tree["percent"] == pytest.approx(5 / 18 * 100)


# Новая задача в закрытом подпроекте откатывает процент: 20/25 = 80%
def test_reopen_drops_percent():
    rows = [task(1), task(2, 1, sp=8, status="done"), task(3, 1, sp=13, actual=8, status="done"),
            task(4, 1, sp=3, status="done"), task(5, 1, sp=1, status="done")]
    assert build_tree(rows, 1)["percent"] == 100
    rows.append(task(6, 1, sp=5))
    assert build_tree(rows, 1)["percent"] == pytest.approx(20 / 25 * 100)


# Дети отсортированы по position, при равенстве — по id
def test_children_order():
    rows = [task(1), task(2, 1, position=2), task(3, 1, position=1), task(4, 1, position=1)]
    assert [c["id"] for c in build_tree(rows, 1)["children"]] == [3, 4, 2]


# Milestones независимы: чужие задачи в дерево не попадают
def test_other_megaproject_ignored():
    rows = [task(1), task(2, 1, sp=3, status="done"), task(10), task(11, 10, sp=5)]
    tree = build_tree(rows, 1)
    assert tree["weight"] == 3
    assert tree["percent"] == 100
