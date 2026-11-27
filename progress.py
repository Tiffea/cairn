from collections import defaultdict

FIELDS = ("id", "parent_id", "title", "description", "done_criteria", "priority", "repeat_target", "repeat_done",
          "due_date", "board_column_id",
          "story_points",
          "actual_points", "status", "position", "created_at", "done_at")


# Вес листа: поправка по факту, если есть, иначе оценка
def leaf_weight(task):
    if task["actual_points"] is not None:
        return task["actual_points"]
    return task["story_points"]


# Вес листа для процента: неоценённая задача (0 SP) считается за 1, чтобы закрытие двигало шкалу;
# пустой milestone остаётся с весом 0 (процент «—»). Копилка баллов считает по leaf_weight — там 0 это 0
def progress_weight(task):
    weight = leaf_weight(task)
    if weight == 0 and task["parent_id"] is not None:
        return 1
    return weight


# Сколько веса листа уже сделано: закрыт — весь; мультизадача — доля выполненных повторов
def leaf_done_weight(task, weight):
    if task["status"] == "done":
        return weight
    if task["repeat_target"]:
        return weight * min(task["repeat_done"], task["repeat_target"]) / task["repeat_target"]
    return 0


# Дерево от root_id с весом и процентом каждого узла
def build_tree(rows, root_id):
    # Разложить строки по id и по родителю
    by_id = {}
    children = defaultdict(list)
    for row in rows:
        by_id[row["id"]] = row
        children[row["parent_id"]].append(row)

    # Обойти узел: у родителя вес — сумма детей, у листа — свой
    def walk(task):
        node = {key: task[key] for key in FIELDS}
        kids = sorted(children[task["id"]], key=lambda t: (t["position"], t["id"]))
        node["children"] = [walk(kid) for kid in kids]

        if node["children"]:
            node["weight"] = sum(c["weight"] for c in node["children"])
            node["done_weight"] = sum(c["done_weight"] for c in node["children"])
        else:
            node["weight"] = progress_weight(task)
            node["done_weight"] = leaf_done_weight(task, node["weight"])

        # Процент; None при нулевом весе (показывается как «—»)
        node["percent"] = node["done_weight"] / node["weight"] * 100 if node["weight"] else None
        return node

    return walk(by_id[root_id])
