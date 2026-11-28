from flask import Blueprint, abort, request

import points
from db import get_db

bp = Blueprint("board", __name__, url_prefix="/api")

# Колонки новой доски: (название, «выполненные», роль). Взятая задача с подзадачами встаёт в «Тему»,
# её подзадачи — в «Подзадачи»
DEFAULT_COLUMNS = (("Сегодня", 0, None), ("Подзадачи", 0, "children"), ("Тема", 0, "topic"), ("Готово", 1, None))
ROLES = ("topic", "children")

# Поля задачи на карточке
CARD_FIELDS = ("id", "title", "status", "priority", "story_points", "actual_points", "due_date",
               "repeat_target", "repeat_done", "board_column_id", "board_position")

# Путь к задаче: названия предков без milestone, от верхнего к ближайшему
PATH_SQL = """
WITH RECURSIVE up(id, parent_id, title, depth) AS (
    SELECT id, parent_id, title, 0 FROM tasks WHERE id = ?
    UNION ALL
    SELECT t.id, t.parent_id, t.title, u.depth + 1 FROM tasks t JOIN up u ON t.id = u.parent_id
)
SELECT title FROM up WHERE depth > 0 AND parent_id IS NOT NULL ORDER BY depth DESC
"""

# Есть ли у задачи внуки (такую на доску взять нельзя)
GRANDCHILD_SQL = "SELECT 1 FROM tasks c JOIN tasks g ON g.parent_id = c.id WHERE c.parent_id = ? LIMIT 1"

# Закрыть ветку целиком
CLOSE_BRANCH_SQL = """
WITH RECURSIVE sub AS (
    SELECT id FROM tasks WHERE id = ?
    UNION ALL
    SELECT t.id FROM tasks t JOIN sub s ON t.parent_id = s.id
)
UPDATE tasks SET status = 'done', done_at = datetime('now') WHERE id IN (SELECT id FROM sub) AND status = 'open'
"""

# Задачи ветки, которые стоят на доске
SUBTREE_ON_BOARD_SQL = """
WITH RECURSIVE sub AS (
    SELECT id FROM tasks WHERE id = ?
    UNION ALL
    SELECT t.id FROM tasks t JOIN sub s ON t.parent_id = s.id
)
SELECT id FROM tasks WHERE id IN (SELECT id FROM sub) AND board_column_id IS NOT NULL
"""


def bad_request(message, **extra):
    return {"error": message, **extra}, 400


# Milestone по id (только корень дерева), иначе 404
def get_milestone(db, milestone_id):
    row = db.execute("SELECT * FROM tasks WHERE id = ? AND parent_id IS NULL", (milestone_id,)).fetchone()
    if row is None:
        abort(404)
    return row


def get_column(db, column_id):
    row = db.execute("SELECT * FROM board_columns WHERE id = ?", (column_id,)).fetchone()
    if row is None:
        abort(404)
    return row


# У новой доски — колонки по умолчанию
def ensure_columns(db, milestone_id):
    if db.execute("SELECT 1 FROM board_columns WHERE milestone_id = ?", (milestone_id,)).fetchone():
        return
    with db:
        for position, (title, is_done, role) in enumerate(DEFAULT_COLUMNS):
            db.execute("INSERT INTO board_columns (milestone_id, title, position, is_done, role) VALUES (?, ?, ?, ?, ?)",
                       (milestone_id, title, position, is_done, role))


def columns_of(db, milestone_id):
    return db.execute("SELECT * FROM board_columns WHERE milestone_id = ? ORDER BY position, id",
                      (milestone_id,)).fetchall()


# Колонки доски с карточками; у каждой колонки — число задач
def board_payload(db, milestone_id):
    milestone = get_milestone(db, milestone_id)
    ensure_columns(db, milestone_id)
    columns = []
    for column in columns_of(db, milestone_id):
        cards = db.execute("SELECT * FROM tasks WHERE board_column_id = ? ORDER BY board_position, id",
                           (column["id"],)).fetchall()
        columns.append({**dict(column), "is_done": bool(column["is_done"]), "count": len(cards), "tasks": [
            {**{key: card[key] for key in CARD_FIELDS},
             "path": [row["title"] for row in db.execute(PATH_SQL, (card["id"],))],
             **children_stats(db, card["id"])}
            for card in cards]})
    return {"milestone": {"id": milestone["id"], "title": milestone["title"]}, "columns": columns}


# У карточки-темы: сколько подзадач и сколько из них закрыто
def children_stats(db, task_id):
    row = db.execute("SELECT COUNT(*), SUM(status = 'done') FROM tasks WHERE parent_id = ?", (task_id,)).fetchone()
    return {"children": row[0], "children_done": row[1] or 0}


def column_by_role(db, milestone_id, role):
    return db.execute("SELECT * FROM board_columns WHERE milestone_id = ? AND role = ? ORDER BY position LIMIT 1",
                      (milestone_id, role)).fetchone()


def done_column(db, milestone_id):
    return db.execute("SELECT * FROM board_columns WHERE milestone_id = ? AND is_done = 1 LIMIT 1",
                      (milestone_id,)).fetchone()


def room_left(db, column, coming):
    if not column["wip_limit"]:
        return True
    count = db.execute("SELECT COUNT(*) FROM tasks WHERE board_column_id = ?", (column["id"],)).fetchone()[0]
    return count + coming <= column["wip_limit"]


# Поставить задачу в колонку на место index (по умолчанию — в конец), перенумеровав колонку
def place(db, task_id, column_id, index=None):
    ids = [row["id"] for row in db.execute(
        "SELECT id FROM tasks WHERE board_column_id = ? AND id != ? ORDER BY board_position, id",
        (column_id, task_id))]
    ids.insert(len(ids) if index is None else max(0, min(index, len(ids))), task_id)
    for position, tid in enumerate(ids):
        db.execute("UPDATE tasks SET board_column_id = ?, board_position = ? WHERE id = ?",
                   (column_id, position, tid))


# После закрытия ветки: её задачи с доски переезжают в колонку «готово» (если она есть)
def after_close(db, task_id):
    for row in db.execute(SUBTREE_ON_BOARD_SQL, (task_id,)).fetchall():
        done = db.execute(
            "SELECT b.id FROM board_columns b JOIN board_columns c ON c.milestone_id = b.milestone_id "
            "JOIN tasks t ON t.board_column_id = c.id WHERE t.id = ? AND b.is_done = 1", (row["id"],)).fetchone()
        if done:
            place(db, row["id"], done["id"])


# После повторного открытия: задача из колонки «готово» возвращается в первую рабочую колонку
def after_reopen(db, task_id):
    task = db.execute(
        "SELECT t.id, c.milestone_id, c.is_done FROM tasks t JOIN board_columns c ON c.id = t.board_column_id "
        "WHERE t.id = ?", (task_id,)).fetchone()
    if task is None or not task["is_done"]:
        return
    first = db.execute("SELECT id FROM board_columns WHERE milestone_id = ? AND is_done = 0 "
                       "ORDER BY position, id LIMIT 1", (task["milestone_id"],)).fetchone()
    if first:
        place(db, task_id, first["id"])
    else:
        db.execute("UPDATE tasks SET board_column_id = NULL WHERE id = ?", (task_id,))


# Новая подзадача у задачи на доске: задача становится темой (едет в колонку тем, если её там нет),
# а подзадача — в колонку подзадач тем (срок не наследует). Лимиты здесь не мешают
def after_new_child(db, parent_id, child_id):
    parent = db.execute("SELECT t.*, c.milestone_id, c.is_done, c.role FROM tasks t "
                        "JOIN board_columns c ON c.id = t.board_column_id WHERE t.id = ?", (parent_id,)).fetchone()
    child = db.execute("SELECT * FROM tasks WHERE id = ?", (child_id,)).fetchone()
    if parent is None or child is None or child["board_column_id"] is not None:
        return
    if db.execute("SELECT 1 FROM tasks WHERE parent_id = ?", (child_id,)).fetchone():
        return
    topic = column_by_role(db, parent["milestone_id"], "topic")
    kids = column_by_role(db, parent["milestone_id"], "children")
    if kids is None:
        return
    if topic and parent["role"] != "topic" and not parent["is_done"]:
        place(db, parent_id, topic["id"])
    if child["status"] == "open":
        place(db, child_id, kids["id"])


# Проверка полей колонки: название (непустое), лимит (целое ≥ 1 или null), «готово» (true/false)
def check_column(data, partial):
    if not isinstance(data, dict):
        return "ожидается JSON-объект"
    if not partial or "title" in data:
        if not isinstance(data.get("title"), str) or not data["title"].strip():
            return "title обязателен"
    limit = data.get("wip_limit")
    if limit is not None and (type(limit) is not int or limit < 1):
        return "wip_limit должен быть целым числом от 1 или null"
    if "is_done" in data and not isinstance(data["is_done"], bool):
        return "is_done должен быть true или false"
    if data.get("role") is not None and data["role"] not in ROLES:
        return "role должен быть topic, children или null"
    return None


# Доска milestone: колонки и карточки (при первом открытии создаются колонки по умолчанию)
@bp.get("/milestones/<int:milestone_id>/board")
def get_board(milestone_id):
    return board_payload(get_db(), milestone_id)


# Новая колонка — в конец доски
@bp.post("/milestones/<int:milestone_id>/columns")
def create_column(milestone_id):
    db = get_db()
    get_milestone(db, milestone_id)
    ensure_columns(db, milestone_id)
    data = request.get_json(silent=True)
    error = check_column(data, partial=False)
    if error:
        return bad_request(error)
    position = db.execute("SELECT COALESCE(MAX(position), -1) + 1 FROM board_columns WHERE milestone_id = ?",
                          (milestone_id,)).fetchone()[0]
    with db:
        if data.get("is_done"):
            db.execute("UPDATE board_columns SET is_done = 0 WHERE milestone_id = ?", (milestone_id,))
        cur = db.execute("INSERT INTO board_columns (milestone_id, title, position, wip_limit, is_done) "
                         "VALUES (?, ?, ?, ?, ?)", (milestone_id, data["title"].strip(), position,
                                                     data.get("wip_limit"), int(data.get("is_done", False))))
    return dict(get_column(db, cur.lastrowid)), 201


# Изменить колонку: название, лимит, «готово» (у доски такая одна — остальные снимаются)
@bp.patch("/columns/<int:column_id>")
def update_column(column_id):
    db = get_db()
    column = get_column(db, column_id)
    data = request.get_json(silent=True)
    error = check_column(data, partial=True)
    if error:
        return bad_request(error)
    with db:
        if "title" in data:
            db.execute("UPDATE board_columns SET title = ? WHERE id = ?", (data["title"].strip(), column_id))
        if "wip_limit" in data:
            db.execute("UPDATE board_columns SET wip_limit = ? WHERE id = ?", (data["wip_limit"], column_id))
        if data.get("is_done") is True:
            db.execute("UPDATE board_columns SET is_done = 0 WHERE milestone_id = ?", (column["milestone_id"],))
        if "is_done" in data:
            db.execute("UPDATE board_columns SET is_done = ? WHERE id = ?", (int(data["is_done"]), column_id))
        if "role" in data:
            # у доски каждая роль — у одной колонки
            if data["role"]:
                db.execute("UPDATE board_columns SET role = NULL WHERE milestone_id = ? AND role = ?",
                           (column["milestone_id"], data["role"]))
            db.execute("UPDATE board_columns SET role = ? WHERE id = ?", (data["role"], column_id))
    return dict(get_column(db, column_id))


# Порядок колонок: ids — все колонки доски в новом порядке
@bp.post("/milestones/<int:milestone_id>/columns/order")
def order_columns(milestone_id):
    db = get_db()
    get_milestone(db, milestone_id)
    ids = (request.get_json(silent=True) or {}).get("ids")
    current = {row["id"] for row in columns_of(db, milestone_id)}
    if not isinstance(ids, list) or set(ids) != current or len(ids) != len(current):
        return bad_request("ids должен содержать все колонки доски ровно по разу")
    with db:
        for position, column_id in enumerate(ids):
            db.execute("UPDATE board_columns SET position = ? WHERE id = ?", (position, column_id))
    return board_payload(db, milestone_id)


# Удалить колонку; её задачи уходят с доски (сами задачи остаются)
@bp.delete("/columns/<int:column_id>")
def delete_column(column_id):
    db = get_db()
    get_column(db, column_id)
    with db:
        db.execute("UPDATE tasks SET board_column_id = NULL WHERE board_column_id = ?", (column_id,))
        db.execute("DELETE FROM board_columns WHERE id = ?", (column_id,))
    return "", 204


# Поставить задачу на доску или переставить. Брать можно задачу без внуков; срок нужен самостоятельной задаче
# (подзадачам темы, которая уже на доске, срок не нужен).
# Задача с подзадачами, которой ещё нет на доске, встаёт в колонку тем, а её подзадачи — в колонку
# подзадач (срок им не ставится — он только у самой темы). В колонку «выполненные» — ветка закрывается (баллы);
# из неё в рабочую — открывается снова
@bp.post("/tasks/<int:task_id>/board")
def put_on_board(task_id):
    db = get_db()
    task = db.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
    if task is None:
        abort(404)
    data = request.get_json(silent=True) or {}
    column_id, index = data.get("column_id"), data.get("index")
    if type(column_id) is not int:
        return bad_request("column_id обязателен")
    if index is not None and type(index) is not int:
        return bad_request("index должен быть числом")
    column = get_column(db, column_id)
    milestone_id = column["milestone_id"]
    if task["parent_id"] is None:
        return bad_request("milestone на доску не берётся")
    if points.milestone_of(db, task_id) != milestone_id:
        return bad_request("колонка с доски другого milestone")
    if db.execute(GRANDCHILD_SQL, (task_id,)).fetchone():
        return bad_request("на доску можно взять задачу, у подзадач которой нет своих подзадач")
    # Срок нужен только самостоятельной задаче (или теме); подзадаче темы, которая уже на доске, — нет
    parent_on_board = db.execute("SELECT board_column_id FROM tasks WHERE id = ?",
                                 (task["parent_id"],)).fetchone()["board_column_id"] is not None
    if not task["due_date"] and not parent_on_board:
        return bad_request("чтобы взять задачу на доску, поставь ей срок", need_due=True)

    children = db.execute("SELECT * FROM tasks WHERE parent_id = ? ORDER BY position, id", (task_id,)).fetchall()
    new_topic = bool(children) and task["board_column_id"] is None
    kids_column = None
    if new_topic:
        column = column_by_role(db, milestone_id, "topic")
        kids_column = column_by_role(db, milestone_id, "children")
        if column is None or kids_column is None:
            return bad_request("на доске нужны колонка тем и колонка подзадач — назначь их в меню колонки (⋯)")
        coming = sum(1 for kid in children if kid["board_column_id"] is None and kid["status"] == "open")
        if not room_left(db, kids_column, coming):
            return {"error": f"В колонке «{kids_column['title']}» не хватит места для {coming} подзадач. "
                             "Освободи место или подними лимит в меню колонки (⋯).", "limit": True}, 409
    if task["board_column_id"] != column["id"] and not room_left(db, column, 1):
        return {"error": f"Колонка «{column['title']}» заполнена: {column['wip_limit']} из {column['wip_limit']}. "
                         "Убери из неё задачу или подними лимит в меню колонки (⋯).",
                "limit": True}, 409

    with db:
        place(db, task_id, column["id"], index)
        if new_topic:
            done = done_column(db, milestone_id)
            for kid in children:
                if kid["board_column_id"] is not None:
                    continue
                if kid["status"] == "open":
                    place(db, kid["id"], kids_column["id"])
                elif done:
                    place(db, kid["id"], done["id"])
        if column["is_done"] and task["status"] == "open":
            leaves = points.open_leaves(db, task_id)
            db.execute(CLOSE_BRANCH_SQL, (task_id,))
            points.credit(db, leaves)
            after_close(db, task_id)
        elif not column["is_done"] and task["status"] == "done":
            points.reopen_chain(db, task_id)
    return board_payload(db, milestone_id)


# Убрать задачу с доски вместе с её подзадачами (в списке всё остаётся, статусы не меняются)
@bp.delete("/tasks/<int:task_id>/board")
def remove_from_board(task_id):
    db = get_db()
    if db.execute("SELECT 1 FROM tasks WHERE id = ?", (task_id,)).fetchone() is None:
        abort(404)
    with db:
        db.execute("UPDATE tasks SET board_column_id = NULL WHERE id = ? OR parent_id = ?", (task_id, task_id))
    return "", 204
