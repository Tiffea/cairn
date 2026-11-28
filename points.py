from progress import leaf_weight

MILESTONE_SQL = """
WITH RECURSIVE up AS (
    SELECT id, parent_id FROM tasks WHERE id = ?
    UNION ALL
    SELECT t.id, t.parent_id FROM tasks t JOIN up u ON t.id = u.parent_id
)
SELECT id FROM up WHERE parent_id IS NULL
"""

OPEN_LEAVES_SQL = """
WITH RECURSIVE sub AS (
    SELECT * FROM tasks WHERE id = ?
    UNION ALL
    SELECT t.* FROM tasks t JOIN sub s ON t.parent_id = s.id
)
SELECT * FROM sub
WHERE status = 'open' AND NOT EXISTS (SELECT 1 FROM tasks c WHERE c.parent_id = sub.id)
"""

DONE_ANCESTORS_SQL = """
WITH RECURSIVE up AS (
    SELECT id, parent_id, status FROM tasks WHERE id = ?
    UNION ALL
    SELECT t.id, t.parent_id, t.status FROM tasks t JOIN up u ON t.id = u.parent_id
)
SELECT id FROM up WHERE status = 'done'
"""


# Milestone, к которому относится задача (корень её ветки)
def milestone_of(db, task_id):
    return db.execute(MILESTONE_SQL, (task_id,)).fetchone()[0]


# Открытые листья в ветке — те, кто получит баллы при её закрытии
def open_leaves(db, task_id):
    return db.execute(OPEN_LEAVES_SQL, (task_id,)).fetchall()


# Начислить баллы за закрытые листья (вес 0 — без записи)
def credit(db, leaves):
    for leaf in leaves:
        weight = leaf_weight(leaf)
        if weight:
            db.execute(
                "INSERT INTO points (milestone_id, amount, reason, task_id) VALUES (?, ?, 'task_done', ?)",
                (milestone_of(db, leaf["id"]), weight, leaf["id"]))


# Списать баллы за задачу, если последнее движение по ней — начисление и копилку после него не сбрасывали
# (баллы, ушедшие в сброс, повторно не списываются — баланс не уходит в минус)
def refund(db, task_id):
    last = db.execute(
        "SELECT * FROM points WHERE task_id = ? AND reason IN ('task_done', 'task_reopened') "
        "ORDER BY id DESC LIMIT 1", (task_id,)).fetchone()
    if not last or last["reason"] != "task_done":
        return
    reset_after = db.execute("SELECT 1 FROM points WHERE milestone_id = ? AND reason = 'reset' AND id > ?",
                             (last["milestone_id"], last["id"])).fetchone()
    if not reset_after:
        db.execute(
            "INSERT INTO points (milestone_id, amount, reason, task_id) VALUES (?, ?, 'task_reopened', ?)",
            (last["milestone_id"], -last["amount"], task_id))


# Открыть задачу и закрытых предков, списав баллы за каждого, кто их получал
def reopen_chain(db, task_id):
    for row in db.execute(DONE_ANCESTORS_SQL, (task_id,)).fetchall():
        refund(db, row["id"])
    db.execute("""
        WITH RECURSIVE up AS (
            SELECT id, parent_id FROM tasks WHERE id = ?
            UNION ALL
            SELECT t.id, t.parent_id FROM tasks t JOIN up u ON t.id = u.parent_id
        )
        UPDATE tasks SET status = 'open', done_at = NULL
        WHERE id IN (SELECT id FROM up) AND status = 'done'
    """, (task_id,))


# Баланс копилки каждого milestone: {id: баллы}
def balances(db):
    rows = db.execute("SELECT milestone_id, SUM(amount) AS total FROM points GROUP BY milestone_id")
    return {row["milestone_id"]: row["total"] for row in rows}
