import json
import os
import urllib.error
import urllib.request

from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp.types import ToolAnnotations

API = os.environ.get("CAIRN_API", "http://127.0.0.1:5000").rstrip("/")

server = MCPServer(
    name="cairn",
    instructions=(
        "Cairn — личный трекер прогресса. Дерево: milestone → проекты → подпроекты → задачи. "
        "Вес задачи — оценка 1–5 (по умолчанию 1); процент считается по закрытым листьям. "
        "Закрытие листа кладёт его вес в копилку milestone, на неё покупаются награды. "
        "У каждого milestone есть канбан-доска: колонки с лимитами, на доску берутся только задачи без подзадач "
        "и только со сроком; задача с подзадачами (без внуков) встаёт в колонку тем, её подзадачи — в колонку подзадач; колонка «выполненные» закрывает задачу. "
        "Прежде чем добавлять или закрывать задачи, посмотри дерево (get_tree) или найди задачу (find_tasks), "
        "чтобы взять правильный id."
    ),
)


# Запрос к REST API Cairn; ошибка сервера → ToolError с его текстом
def call(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(f"{API}/api{path}", data=data, method=method,
                                 headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            raw = resp.read()
            return resp.status, json.loads(raw) if raw else {}
    except urllib.error.HTTPError as err:
        try:
            payload = json.load(err)
        except ValueError:
            payload = {"error": err.reason}
        return err.code, payload
    except urllib.error.URLError as err:
        raise ToolError(f"Cairn API недоступен ({API}): {err.reason}") from err


# Успешный ответ или ToolError
def ok(status, payload):
    if status == 404:
        raise ToolError("Не найдено — проверь id (list_milestones, get_tree).")
    if status >= 400:
        raise ToolError(payload.get("error", f"HTTP {status}") if isinstance(payload, dict) else f"HTTP {status}")
    return payload


# Процент для текста: целое или «—»
def pct(value):
    return "—" if value is None else f"{round(value)}%"


# Дерево в виде текстового списка с отступами — компактно и удобно читать
def outline(task, depth=0):
    mark = "x" if task["status"] == "done" else " "
    repeat = f", повторы {task['repeat_done']}/{task['repeat_target']}" if task.get("repeat_target") else ""
    repeat += f", срок {task['due_date']}" if task.get("due_date") else ""
    line = f"{'  ' * depth}- [{mark}] {task['title']} (id {task['id']}, {task['weight']} SP, {pct(task['percent'])}{repeat})"
    return "\n".join([line, *(outline(child, depth + 1) for child in task["children"])])


@server.tool(annotations=ToolAnnotations(read_only_hint=True))
def list_milestones() -> str:
    """Список milestones: id, название, процент выполнения и баланс копилки."""
    milestones = ok(*call("GET", "/milestones"))
    if not milestones:
        return "Milestones пока нет."
    return "\n".join(
        f"- {m['title']} (id {m['id']}): {pct(m['percent'])}, вес {m['weight']} SP, копилка {m['points']}"
        for m in milestones)


@server.tool(annotations=ToolAnnotations(read_only_hint=True))
def get_tree(task_id: int) -> str:
    """Дерево задачи или milestone со всеми подзадачами: [x] — закрыта, вес в SP и процент у каждого узла."""
    return outline(ok(*call("GET", f"/tasks/{task_id}/tree")))


@server.tool()
def add_task(title: str, parent_id: int | None = None, story_points: int = 1,
             done_criteria: str | None = None, priority: bool = False,
             description: str | None = None, repeat_target: int | None = None,
             due_date: str | None = None) -> str:
    """Добавить задачу. title — конкретная измеримая цель (не «Linux», а «ответить на основные вопросы
    собеседования по Linux»). done_criteria — когда задача считается сделанной. priority — приоритетная ли.
    parent_id — куда (без него создаётся новый milestone). story_points — оценка 1–5 (по умолчанию 1).
    description — Markdown, можно с чекбоксами - [ ]. repeat_target — мультизадача: сколько раз сделать (2–100).
    due_date — срок, ГГГГ-ММ-ДД."""
    body = {"title": title, "parent_id": parent_id, "story_points": story_points, "priority": priority}
    for key, value in (("done_criteria", done_criteria), ("description", description),
                       ("repeat_target", repeat_target), ("due_date", due_date)):
        if value is not None:
            body[key] = value
    task = ok(*call("POST", "/tasks", body))
    return f"Создана задача «{task['title']}» (id {task['id']}, {task['story_points']} SP)."


@server.tool(annotations=ToolAnnotations(destructive_hint=True))
def close_task(task_id: int, actual_points: int | None = None, force: bool = False) -> str:
    """Закрыть задачу. actual_points — вес по факту (1–5), только для листа.
    Родителя с открытыми задачами внутри закрыть нельзя; force=True закрывает его вместе со всей веткой —
    используй только если пользователь прямо попросил."""
    body = {"force": force}
    if actual_points is not None:
        body["actual_points"] = actual_points
    status, payload = call("POST", f"/tasks/{task_id}/close", body)
    if status == 409:
        raise ToolError(f"Внутри открытых задач: {payload['open_descendants']}. "
                        "Закрой их или спроси пользователя, закрыть ли всю ветку (force=True).")
    task = ok(status, payload)
    return f"Закрыта задача «{task['title']}» (id {task['id']})."


@server.tool()
def update_task(task_id: int, title: str | None = None, description: str | None = None,
                story_points: int | None = None, actual_points: int | None = None,
                priority: bool | None = None, done_criteria: str | None = None,
                repeat_target: int | None = None, due_date: str | None = None) -> str:
    """Изменить задачу: меняются только переданные поля. story_points и actual_points — 1–5
    (actual_points только у листа; 0 — сбросить поправку). done_criteria — когда задача считается сделанной
    (пустая строка — убрать). description — Markdown целиком, заменяет старое описание.
    repeat_target — сделать мультизадачей на N повторов (2–100); 0 — снова обычная задача.
    due_date — срок ГГГГ-ММ-ДД (пустая строка — убрать срок)."""
    body = {}
    for key, value in (("title", title), ("description", description), ("story_points", story_points),
                       ("priority", priority)):
        if value is not None:
            body[key] = value
    if actual_points is not None:
        body["actual_points"] = actual_points or None
    if done_criteria is not None:
        body["done_criteria"] = done_criteria.strip() or None
    if repeat_target is not None:
        body["repeat_target"] = repeat_target or None
    if due_date is not None:
        body["due_date"] = due_date.strip() or None
    if not body:
        raise ToolError("Нечего менять — передай хотя бы одно поле.")
    task = ok(*call("PATCH", f"/tasks/{task_id}", body))
    return f"Изменена задача «{task['title']}» (id {task['id']}): {', '.join(body)}."


@server.tool()
def add_repeat(task_id: int, delta: int = 1) -> str:
    """Мультизадача: засчитать выполненный повтор (delta=1) или отменить (delta=-1).
    На последнем повторе задача закрывается сама."""
    task = ok(*call("POST", f"/tasks/{task_id}/repeat", {"delta": delta}))
    state = "закрыта" if task["status"] == "done" else "открыта"
    return f"«{task['title']}»: {task['repeat_done']}/{task['repeat_target']}, {state}."


@server.tool()
def move_task(task_id: int, parent_id: int | None = None) -> str:
    """Перенести задачу вместе со всеми подзадачами к другому родителю. parent_id не указан — задача
    становится milestone. Нельзя перенести задачу внутрь самой себя."""
    task = ok(*call("POST", f"/tasks/{task_id}/move", {"parent_id": parent_id}))
    where = f"в id {parent_id}" if parent_id is not None else "в корень (теперь это milestone)"
    return f"Задача «{task['title']}» (id {task['id']}) перенесена {where}."


@server.tool(annotations=ToolAnnotations(read_only_hint=True))
def list_rewards(milestone_id: int) -> str:
    """Копилка milestone: баланс, награды с ценой (хватает ли баллов) и последние движения баллов."""
    points = ok(*call("GET", f"/milestones/{milestone_id}/points"))
    rewards = ok(*call("GET", f"/milestones/{milestone_id}/rewards"))
    lines = [f"Баланс: {points['balance']}", "Награды:"]
    lines += [f"- {r['title']} (id {r['id']}): {r['cost']} ({'хватает' if r['affordable'] else 'не хватает'})"
              for r in rewards] or ["- нет"]
    lines.append("Последние движения:")
    for h in points["history"][:10]:
        what = "сброс копилки" if h["reason"] == "reset" else h["task_title"] or h["reward_title"] or "удалено"
        lines.append(f"- {h['amount']:+d} {h['reason']}: {what} ({h['created_at']} UTC)")
    return "\n".join(lines)


@server.tool()
def reopen_task(task_id: int) -> str:
    """Открыть закрытую задачу снова (закрытые предки тоже открываются, баллы за неё списываются)."""
    task = ok(*call("POST", f"/tasks/{task_id}/reopen"))
    return f"Задача «{task['title']}» (id {task['id']}) снова открыта."


@server.tool(annotations=ToolAnnotations(destructive_hint=True))
def delete_task(task_id: int) -> str:
    """Удалить задачу вместе со всеми подзадачами — безвозвратно. Перед вызовом подтверди у пользователя."""
    result = ok(*call("DELETE", f"/tasks/{task_id}"))
    return f"Удалено задач: {result['deleted']}."


# Все задачи плоским списком: (задача, путь из названий предков, milestone)
def all_tasks():
    result = []
    def walk(task, path, milestone):
        result.append((task, path, milestone))
        for child in task["children"]:
            walk(child, [*path, task["title"]], milestone)
    for m in ok(*call("GET", "/milestones")):
        walk(ok(*call("GET", f"/tasks/{m['id']}/tree")), [], m["title"])
    return result


def task_line(task, path):
    extra = []
    if task.get("due_date"):
        extra.append(f"срок {task['due_date']}")
    if task.get("priority"):
        extra.append("приоритет")
    if task.get("board_column_id"):
        extra.append(f"на доске, колонка {task['board_column_id']}")
    where = " › ".join(path) or "milestone"
    mark = "x" if task["status"] == "done" else " "
    return f"- [{mark}] {task['title']} (id {task['id']}, {task['weight']} SP; {where}{'; ' + ', '.join(extra) if extra else ''})"


@server.tool(annotations=ToolAnnotations(read_only_hint=True))
def find_tasks(query: str, include_done: bool = False) -> str:
    """Найти задачи по части названия во всех milestones. include_done — показывать и закрытые."""
    q = query.strip().lower()
    found = [(t, p) for t, p, _ in all_tasks()
             if q in t["title"].lower() and (include_done or t["status"] == "open")]
    return "\n".join(task_line(t, p) for t, p in found[:50]) or "Ничего не найдено."


@server.tool(annotations=ToolAnnotations(read_only_hint=True))
def due_tasks(days: int = 14) -> str:
    """Открытые задачи со сроком: просроченные и те, что истекают в ближайшие days дней, по порядку срока."""
    from datetime import date, timedelta
    limit = (date.today() + timedelta(days=days)).isoformat()
    found = sorted(((t, p) for t, p, _ in all_tasks()
                    if t["status"] == "open" and t.get("due_date") and t["due_date"] <= limit),
                   key=lambda item: item[0]["due_date"])
    today = date.today().isoformat()
    lines = [("ПРОСРОЧЕНО " if t["due_date"] < today else "") + task_line(t, p)[2:] for t, p in found]
    return "\n".join(f"- {line}" for line in lines) or f"Нет задач со сроком в ближайшие {days} дн."


# --- Канбан ---

@server.tool(annotations=ToolAnnotations(read_only_hint=True))
def get_board(milestone_id: int) -> str:
    """Канбан-доска milestone: колонки (id, лимит, «выполненные») и карточки в них по порядку."""
    board = ok(*call("GET", f"/milestones/{milestone_id}/board"))
    lines = [f"Доска «{board['milestone']['title']}»:"]
    for c in board["columns"]:
        limit = f"{c['count']}/{c['wip_limit']}" if c["wip_limit"] else str(c["count"])
        role = {"topic": ", колонка тем", "children": ", колонка подзадач тем"}.get(c["role"], "")
        lines.append(f"## {c['title']} (колонка id {c['id']}, задач {limit}{', выполненные' if c['is_done'] else ''}{role})")
        for t in c["tasks"]:
            path = " › ".join(t["path"])
            lines.append(f"- {t['title']} (id {t['id']}, срок {t['due_date']}{'; ' + path if path else ''})")
    return "\n".join(lines)


@server.tool()
def board_put(task_id: int, column_id: int, index: int | None = None, due_date: str | None = None) -> str:
    """Поставить задачу на доску или переставить в другую колонку. index — место в колонке (0 — наверх,
    без него — в конец). Брать можно задачу без внуков; самостоятельной задаче нужен срок — если его нет, передай due_date (ГГГГ-ММ-ДД); подзадачам темы, которая уже на доске, срок не нужен.
    Задача с подзадачами (тема) встаёт в колонку тем, её подзадачи — в колонку подзадач (срок у них не меняется).
    Закрытую задачу можно взять — она откроется. В колонку «выполненные» — ветка закрывается."""
    if due_date:
        ok(*call("PATCH", f"/tasks/{task_id}", {"due_date": due_date}))
    body = {"column_id": column_id} | ({"index": index} if index is not None else {})
    board = ok(*call("POST", f"/tasks/{task_id}/board", body))
    column = next(c for c in board["columns"] if c["id"] == column_id)
    return f"Задача id {task_id} в колонке «{column['title']}» (всего в колонке: {column['count']})."


@server.tool()
def board_remove(task_id: int) -> str:
    """Убрать задачу с доски (в списке она остаётся)."""
    ok(*call("DELETE", f"/tasks/{task_id}/board"))
    return f"Задача id {task_id} убрана с доски."


@server.tool()
def board_column_add(milestone_id: int, title: str, wip_limit: int | None = None, is_done: bool = False) -> str:
    """Добавить колонку в конец доски. wip_limit — сколько задач максимум; is_done — колонка выполненных
    (у доски такая одна — с прежней отметка снимется)."""
    body = {"title": title, "is_done": is_done} | ({"wip_limit": wip_limit} if wip_limit else {})
    column = ok(*call("POST", f"/milestones/{milestone_id}/columns", body))
    return f"Колонка «{column['title']}» добавлена (id {column['id']})."


@server.tool()
def board_column_update(column_id: int, title: str | None = None, wip_limit: int | None = None,
                        is_done: bool | None = None, role: str | None = None) -> str:
    """Изменить колонку: название, лимит (0 — убрать лимит), колонка выполненных, роль: "topic" — колонка тем,
    "children" — колонка подзадач тем, "none" — без роли (у доски каждая роль — у одной колонки)."""
    body = {}
    if role is not None:
        body["role"] = None if role == "none" else role
    if title is not None:
        body["title"] = title
    if wip_limit is not None:
        body["wip_limit"] = wip_limit or None
    if is_done is not None:
        body["is_done"] = is_done
    if not body:
        raise ToolError("Нечего менять — передай хотя бы одно поле.")
    column = ok(*call("PATCH", f"/columns/{column_id}", body))
    return f"Колонка «{column['title']}» (id {column_id}) изменена: {', '.join(body)}."


@server.tool(annotations=ToolAnnotations(destructive_hint=True))
def board_column_delete(column_id: int) -> str:
    """Удалить колонку; её задачи уходят с доски, но остаются в списке."""
    ok(*call("DELETE", f"/columns/{column_id}"))
    return f"Колонка id {column_id} удалена."


@server.tool()
def board_columns_order(milestone_id: int, column_ids: list[int]) -> str:
    """Переставить колонки: column_ids — все колонки доски в новом порядке слева направо."""
    board = ok(*call("POST", f"/milestones/{milestone_id}/columns/order", {"ids": column_ids}))
    return "Порядок: " + " → ".join(c["title"] for c in board["columns"])


# --- Награды ---

@server.tool()
def reward_add(milestone_id: int, title: str, cost: int) -> str:
    """Добавить награду в копилку milestone: название и цена в баллах (многоразовая)."""
    reward = ok(*call("POST", f"/milestones/{milestone_id}/rewards", {"title": title, "cost": cost}))
    return f"Награда «{reward['title']}» за {reward['cost']} (id {reward['id']})."


@server.tool()
def reward_update(reward_id: int, title: str | None = None, cost: int | None = None) -> str:
    """Изменить награду: название и/или цену."""
    body = {k: v for k, v in (("title", title), ("cost", cost)) if v is not None}
    if not body:
        raise ToolError("Нечего менять — передай title или cost.")
    reward = ok(*call("PATCH", f"/rewards/{reward_id}", body))
    return f"Награда «{reward['title']}» теперь стоит {reward['cost']}."


@server.tool(annotations=ToolAnnotations(destructive_hint=True))
def reward_delete(reward_id: int) -> str:
    """Удалить награду (прошлые покупки в истории остаются)."""
    ok(*call("DELETE", f"/rewards/{reward_id}"))
    return f"Награда id {reward_id} удалена."


@server.tool()
def reward_claim(reward_id: int) -> str:
    """Забрать награду: списать её цену из копилки. Если баллов не хватает — ошибка с балансом."""
    status, payload = call("POST", f"/rewards/{reward_id}/claim")
    if status == 409:
        raise ToolError(f"Не хватает баллов: есть {payload['balance']}, нужно {payload['cost']}.")
    result = ok(status, payload)
    return f"Забрана «{result['reward']['title']}». Осталось баллов: {result['balance']}."


if __name__ == "__main__":
    server.run("stdio")
