from datetime import date

from flask import Blueprint, abort, request

import board
import points
from db import get_db
from progress import build_tree

bp = Blueprint("api", __name__, url_prefix="/api")

POINTS = (0, 1, 2, 3, 4, 5)

SUMMARY = ("id", "title", "status", "weight", "done_weight", "percent")

SUBTREE_CTE = """
WITH RECURSIVE sub AS (
    SELECT * FROM tasks WHERE id = ?
    UNION ALL
    SELECT t.* FROM tasks t JOIN sub s ON t.parent_id = s.id
)
"""

SUBTREE_SQL = SUBTREE_CTE + "SELECT * FROM sub"

OPEN_DESCENDANTS_SQL = SUBTREE_CTE + "SELECT COUNT(*) FROM sub WHERE status = 'open' AND id != ?"

CLOSE_SUBTREE_SQL = SUBTREE_CTE + """
UPDATE tasks SET status = 'done', done_at = datetime('now')
WHERE id IN (SELECT id FROM sub) AND status = 'open'
"""


# Ответ 400 с текстом ошибки
def bad_request(message):
    return {"error": message}, 400


# Проверка «когда считается сделанной» (строка или null), приоритета (true/false) и повторов (2–100 или null)
def check_criteria_and_priority(data):
    criteria = data.get("done_criteria")
    if criteria is not None and not isinstance(criteria, str):
        return "done_criteria должен быть строкой"
    if "priority" in data and not isinstance(data["priority"], bool):
        return "priority должен быть true или false"
    target = data.get("repeat_target")
    if target is not None and (type(target) is not int or not 2 <= target <= 100):
        return "repeat_target должен быть числом от 2 до 100 или null"
    due = data.get("due_date")
    if due is not None:
        try:
            date.fromisoformat(due)
        except (TypeError, ValueError):
            return "due_date должен быть датой ГГГГ-ММ-ДД или null"
    return None


# Проверка, что сервер жив
@bp.get("/health")
def health():
    return {"status": "ok"}


# Удалить все данные: задачи, награды, историю баллов. Только с подтверждением {"confirm": "удалить"}
@bp.post("/reset")
def reset_all():
    data = request.get_json(silent=True) or {}
    if data.get("confirm") != "удалить":
        return bad_request('для удаления всех данных пришли {"confirm": "удалить"}')
    db = get_db()
    counts = {table: db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
              for table in ("tasks", "rewards", "points")}
    with db:
        db.execute("DELETE FROM points")
        db.execute("DELETE FROM rewards")
        db.execute("DELETE FROM tasks")
    return {"deleted": counts}


# Список milestones с процентами (без детей)
@bp.get("/milestones")
def list_milestones():
    rows = get_db().execute("SELECT * FROM tasks").fetchall()
    roots = sorted((r for r in rows if r["parent_id"] is None),
                   key=lambda r: (r["position"], r["id"]))
    balances = points.balances(get_db())
    result = []
    for root in roots:
        tree = build_tree(rows, root["id"])
        summary = {key: tree[key] for key in SUMMARY}
        summary["points"] = balances.get(root["id"], 0)
        result.append(summary)
    return result


# Дерево от любого узла: сам узел и все потомки с процентами
@bp.get("/tasks/<int:task_id>/tree")
def task_tree(task_id):
    rows = get_db().execute(SUBTREE_SQL, (task_id,)).fetchall()
    if not rows:
        abort(404)
    return build_tree(rows, task_id)


# Создать задачу; закрытые предки снова открываются
@bp.post("/tasks")
def create_task():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return bad_request("ожидается JSON-объект")

    # Проверка полей
    title = (data.get("title") or "").strip()
    if not title:
        return bad_request("title обязателен")
    story_points = data.get("story_points", 1)
    if type(story_points) is not int or story_points not in POINTS:
        return bad_request(f"story_points должен быть одним из {POINTS}")
    parent_id = data.get("parent_id")
    # У задачи (не milestone) оценка минимум 1: что видно в шкале 1–5, то и считается
    if parent_id is not None and story_points == 0:
        story_points = 1
    if parent_id is None:
        story_points = 0
    error = check_criteria_and_priority(data)
    if error:
        return bad_request(error)

    db = get_db()
    if parent_id is not None and not db.execute(
            "SELECT 1 FROM tasks WHERE id = ?", (parent_id,)).fetchone():
        return bad_request("родитель не найден")

    # Новая задача встаёт в конец среди соседей
    position = db.execute(
        "SELECT COALESCE(MAX(position) + 1, 0) FROM tasks WHERE parent_id IS ?",
        (parent_id,)).fetchone()[0]

    # Вставка и открытие закрытых предков — одной транзакцией
    with db:
        cur = db.execute(
            "INSERT INTO tasks (parent_id, title, description, done_criteria, priority, repeat_target, "
            "due_date, story_points, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (parent_id, title, data.get("description"), data.get("done_criteria"),
             int(data.get("priority", False)), data.get("repeat_target"), data.get("due_date"),
             story_points, position))
        if parent_id is not None:
            points.reopen_chain(db, parent_id)
            # родитель стал задачей с подзадачами — на доске ему больше не место
            db.execute("UPDATE tasks SET board_column_id = NULL WHERE id = ?", (parent_id,))

    task = db.execute("SELECT * FROM tasks WHERE id = ?", (cur.lastrowid,)).fetchone()
    return dict(task), 201


# Закрыть задачу; родителя — только когда всё внутри закрыто, или с force
@bp.post("/tasks/<int:task_id>/close")
def close_task(task_id):
    data = request.get_json(silent=True) or {}
    if not isinstance(data, dict):
        return bad_request("ожидается JSON-объект")

    db = get_db()
    task = db.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
    if task is None:
        abort(404)
    if task["status"] == "done":
        return bad_request("задача уже закрыта")

    has_children = db.execute(
        "SELECT 1 FROM tasks WHERE parent_id = ?", (task_id,)).fetchone() is not None

    # Вес по факту — только у листа и только по шкале
    actual_points = data.get("actual_points")
    if actual_points is not None:
        if has_children:
            return bad_request("у родителя вес считается по детям")
        if type(actual_points) is not int or actual_points not in POINTS:
            return bad_request(f"actual_points должен быть одним из {POINTS}")

    # Открытые потомки блокируют закрытие без force
    open_count = db.execute(OPEN_DESCENDANTS_SQL, (task_id, task_id)).fetchone()[0]
    if open_count and data.get("force") is not True:
        return {"error": "внутри есть открытые задачи", "open_descendants": open_count}, 409

    # Закрыть узел вместе со всеми открытыми потомками; листья кладут вес в копилку milestone
    with db:
        if actual_points is not None:
            db.execute("UPDATE tasks SET actual_points = ? WHERE id = ?", (actual_points, task_id))
        leaves = points.open_leaves(db, task_id)
        db.execute(CLOSE_SUBTREE_SQL, (task_id,))
        points.credit(db, leaves)
        board.after_close(db, task_id)

    return dict(db.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone())


# Открыть закрытую задачу; закрытые предки тоже открываются, потомки остаются как есть
@bp.post("/tasks/<int:task_id>/reopen")
def reopen_task(task_id):
    db = get_db()
    task = db.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
    if task is None:
        abort(404)
    if task["status"] == "open":
        return bad_request("задача уже открыта")

    with db:
        points.reopen_chain(db, task_id)
        board.after_reopen(db, task_id)

    return dict(db.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone())


EDITABLE = ("title", "description", "done_criteria", "priority", "repeat_target", "due_date",
            "story_points", "actual_points")


# Изменить поля задачи; статус меняется только через close/reopen
@bp.patch("/tasks/<int:task_id>")
def update_task(task_id):
    data = request.get_json(silent=True)
    if not isinstance(data, dict) or not data:
        return bad_request("ожидается непустой JSON-объект")
    unknown = set(data) - set(EDITABLE)
    if unknown:
        return bad_request(f"нельзя менять поля: {', '.join(sorted(unknown))}")

    db = get_db()
    task = db.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
    if task is None:
        abort(404)

    # Проверка каждого присланного поля
    if "title" in data:
        if not isinstance(data["title"], str) or not data["title"].strip():
            return bad_request("title не может быть пустым")
        data["title"] = data["title"].strip()
    if "description" in data and data["description"] is not None \
            and not isinstance(data["description"], str):
        return bad_request("description должен быть строкой")
    error = check_criteria_and_priority(data)
    if error:
        return bad_request(error)
    if "priority" in data:
        data["priority"] = int(data["priority"])
    if "story_points" in data:
        sp = data["story_points"]
        if type(sp) is not int or sp not in POINTS:
            return bad_request(f"story_points должен быть одним из {POINTS}")
    if data.get("actual_points") is not None:
        ap = data["actual_points"]
        if type(ap) is not int or ap not in POINTS:
            return bad_request(f"actual_points должен быть одним из {POINTS}")
        if db.execute("SELECT 1 FROM tasks WHERE parent_id = ?", (task_id,)).fetchone():
            return bad_request("у родителя вес считается по детям")

    # Обновить только присланные поля
    assignments = ", ".join(f"{field} = ?" for field in data)
    with db:
        db.execute(f"UPDATE tasks SET {assignments} WHERE id = ?", (*data.values(), task_id))

    return dict(db.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone())


# Перенести задачу с веткой к другому родителю (null — сделать milestone)
@bp.post("/tasks/<int:task_id>/move")
def move_task(task_id):
    data = request.get_json(silent=True)
    if not isinstance(data, dict) or "parent_id" not in data:
        return bad_request("ожидается JSON с parent_id")
    parent_id = data["parent_id"]
    if parent_id is not None and type(parent_id) is not int:
        return bad_request("parent_id должен быть числом или null")

    db = get_db()
    subtree = db.execute(SUBTREE_SQL, (task_id,)).fetchall()
    if not subtree:
        abort(404)

    # Новый родитель существует и не лежит внутри переносимой ветки
    if parent_id is not None:
        if not db.execute("SELECT 1 FROM tasks WHERE id = ?", (parent_id,)).fetchone():
            return bad_request("родитель не найден")
        if parent_id in {row["id"] for row in subtree}:
            return bad_request("нельзя перенести задачу внутрь самой себя")

    # Встать в конец среди новых соседей
    position = db.execute(
        "SELECT COALESCE(MAX(position) + 1, 0) FROM tasks WHERE parent_id IS ? AND id != ?",
        (parent_id, task_id)).fetchone()[0]

    # Перенос; если в ветке есть открытые задачи — открыть закрытых новых предков
    old_milestone = points.milestone_of(db, task_id)
    with db:
        db.execute("UPDATE tasks SET parent_id = ?, position = ? WHERE id = ?",
                   (parent_id, position, task_id))
        if parent_id is not None and any(row["status"] == "open" for row in subtree):
            points.reopen_chain(db, parent_id)
        if parent_id is not None:
            db.execute("UPDATE tasks SET board_column_id = NULL WHERE id = ?", (parent_id,))
        # ушла в другой milestone (или сама стала им) — доска старого milestone её не держит
        if parent_id is None or points.milestone_of(db, task_id) != old_milestone:
            db.execute(SUBTREE_CTE + "UPDATE tasks SET board_column_id = NULL WHERE id IN (SELECT id FROM sub)",
                       (task_id,))

    return dict(db.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone())


# Удалить задачу со всей веткой; вернуть число удалённых
@bp.delete("/tasks/<int:task_id>")
def delete_task(task_id):
    db = get_db()
    count = len(db.execute(SUBTREE_SQL, (task_id,)).fetchall())
    if not count:
        abort(404)

    with db:
        db.execute("DELETE FROM tasks WHERE id = ?", (task_id,))

    return {"deleted": count}


# Мультизадача: +1 или −1 выполненный повтор. На последнем повторе задача закрывается
# (баллы в копилку — как при обычном закрытии); −1 у закрытой открывает её снова (баллы списываются)
@bp.post("/tasks/<int:task_id>/repeat")
def repeat_task(task_id):
    data = request.get_json(silent=True) or {}
    delta = data.get("delta", 1)
    if delta not in (1, -1) or type(delta) is not int:
        return bad_request("delta должен быть 1 или -1")
    db = get_db()
    task = db.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
    if task is None:
        abort(404)
    if not task["repeat_target"]:
        return bad_request("это не мультизадача")
    if db.execute("SELECT 1 FROM tasks WHERE parent_id = ?", (task_id,)).fetchone():
        return bad_request("у мультизадачи не должно быть подзадач")

    target = task["repeat_target"]
    done = max(0, min(target, task["repeat_done"] + delta))
    with db:
        if task["status"] == "done" and delta == -1:
            points.reopen_chain(db, task_id)
            board.after_reopen(db, task_id)
            done = target - 1
        db.execute("UPDATE tasks SET repeat_done = ? WHERE id = ?", (done, task_id))
        if done == target and task["status"] == "open":
            leaves = points.open_leaves(db, task_id)
            db.execute(CLOSE_SUBTREE_SQL, (task_id,))
            points.credit(db, leaves)
            board.after_close(db, task_id)

    return dict(db.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone())
