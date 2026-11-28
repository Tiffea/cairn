from flask import Blueprint, abort, request

from api import bad_request
from db import get_db

bp = Blueprint("rewards", __name__, url_prefix="/api")

HISTORY_SQL = """
SELECT p.id, p.amount, p.reason, p.created_at,
       p.task_id, t.title AS task_title, p.reward_id, r.title AS reward_title
FROM points p
LEFT JOIN tasks t ON t.id = p.task_id
LEFT JOIN rewards r ON r.id = p.reward_id
WHERE p.milestone_id = ?
ORDER BY p.id DESC
LIMIT 100
"""


# Milestone по id или 404; задача с родителем — не milestone
def get_milestone(db, milestone_id):
    row = db.execute("SELECT * FROM tasks WHERE id = ?", (milestone_id,)).fetchone()
    if row is None or row["parent_id"] is not None:
        abort(404)
    return row


# Награда по id или 404
def get_reward(db, reward_id):
    row = db.execute("SELECT * FROM rewards WHERE id = ?", (reward_id,)).fetchone()
    if row is None:
        abort(404)
    return row


# Баланс копилки milestone
def balance(db, milestone_id):
    return db.execute("SELECT COALESCE(SUM(amount), 0) FROM points WHERE milestone_id = ?",
                      (milestone_id,)).fetchone()[0]


# Проверка названия и цены; partial — можно прислать не всё (для изменения)
def validate_reward(data, partial=False):
    if not isinstance(data, dict) or not data:
        return "ожидается JSON-объект"
    unknown = set(data) - {"title", "cost"}
    if unknown:
        return f"нельзя менять поля: {', '.join(sorted(unknown))}"
    if "title" in data or not partial:
        title = data.get("title")
        if not isinstance(title, str) or not title.strip():
            return "title обязателен"
    if "cost" in data or not partial:
        cost = data.get("cost")
        if type(cost) is not int or cost <= 0:
            return "cost должен быть целым числом больше 0"
    return None


# Копилка milestone: баланс и история движений (новые сверху)
@bp.get("/milestones/<int:milestone_id>/points")
def milestone_points(milestone_id):
    db = get_db()
    get_milestone(db, milestone_id)
    history = [dict(row) for row in db.execute(HISTORY_SQL, (milestone_id,))]
    return {"balance": balance(db, milestone_id), "history": history}


# Награды milestone, дешёвые сверху; affordable — хватает ли баллов сейчас
@bp.get("/milestones/<int:milestone_id>/rewards")
def list_rewards(milestone_id):
    db = get_db()
    get_milestone(db, milestone_id)
    points = balance(db, milestone_id)
    rows = db.execute("SELECT * FROM rewards WHERE milestone_id = ? ORDER BY cost, id", (milestone_id,))
    return [{**dict(row), "affordable": row["cost"] <= points} for row in rows]


# Создать награду в milestone
@bp.post("/milestones/<int:milestone_id>/rewards")
def create_reward(milestone_id):
    db = get_db()
    get_milestone(db, milestone_id)
    data = request.get_json(silent=True)
    error = validate_reward(data)
    if error:
        return bad_request(error)
    with db:
        cur = db.execute("INSERT INTO rewards (milestone_id, title, cost) VALUES (?, ?, ?)",
                         (milestone_id, data["title"].strip(), data["cost"]))
    return dict(get_reward(db, cur.lastrowid)), 201


# Изменить название или цену награды
@bp.patch("/rewards/<int:reward_id>")
def update_reward(reward_id):
    db = get_db()
    get_reward(db, reward_id)
    data = request.get_json(silent=True)
    error = validate_reward(data, partial=True)
    if error:
        return bad_request(error)
    if "title" in data:
        data["title"] = data["title"].strip()
    assignments = ", ".join(f"{field} = ?" for field in data)
    with db:
        db.execute(f"UPDATE rewards SET {assignments} WHERE id = ?", (*data.values(), reward_id))
    return dict(get_reward(db, reward_id))


# Удалить награду; прошлые покупки в истории остаются
@bp.delete("/rewards/<int:reward_id>")
def delete_reward(reward_id):
    db = get_db()
    get_reward(db, reward_id)
    with db:
        db.execute("DELETE FROM rewards WHERE id = ?", (reward_id,))
    return {"deleted": 1}


# Сбросить копилку: одна запись «сброс» на минус весь баланс — баланс 0, история остаётся
@bp.post("/milestones/<int:milestone_id>/points/reset")
def reset_points(milestone_id):
    db = get_db()
    get_milestone(db, milestone_id)
    points = balance(db, milestone_id)
    if points:
        with db:
            db.execute("INSERT INTO points (milestone_id, amount, reason) VALUES (?, ?, 'reset')", (milestone_id, -points))
    return {"balance": balance(db, milestone_id), "reset": points}


# Забрать награду: если баллов хватает — списать цену; иначе 409 с балансом и ценой
@bp.post("/rewards/<int:reward_id>/claim")
def claim_reward(reward_id):
    db = get_db()
    reward = get_reward(db, reward_id)
    points = balance(db, reward["milestone_id"])
    if points < reward["cost"]:
        return {"error": "не хватает баллов", "balance": points, "cost": reward["cost"]}, 409
    with db:
        db.execute("INSERT INTO points (milestone_id, amount, reason, reward_id) VALUES (?, ?, 'reward', ?)",
                   (reward["milestone_id"], -reward["cost"], reward_id))
    return {"balance": balance(db, reward["milestone_id"]), "reward": dict(reward)}
