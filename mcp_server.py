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
        "Вес задачи — оценка 1–5 (0 — без оценки, в процентах считается за 1); процент считается по закрытым листьям. "
        "Закрытие листа кладёт его вес в копилку milestone, на неё покупаются награды. "
        "Прежде чем добавлять или закрывать задачи, посмотри дерево, чтобы взять правильный id."
    ),
)


# Запрос к REST API Cairn; ошибка сервера → ToolError с его текстом
def call(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(f"{API}/api{path}", data=data, method=method,
                                 headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            return resp.status, json.load(resp)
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
def add_task(title: str, parent_id: int | None = None, story_points: int = 0,
             done_criteria: str | None = None, priority: bool = False,
             description: str | None = None, repeat_target: int | None = None,
             due_date: str | None = None) -> str:
    """Добавить задачу. title — конкретная измеримая цель (не «Linux», а «ответить на основные вопросы
    собеседования по Linux»). done_criteria — когда задача считается сделанной. priority — приоритетная ли.
    parent_id — куда (без него создаётся новый milestone). story_points — оценка 1–5 (0 — без оценки).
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
    lines += [f"- {r['title']}: {r['cost']} ({'хватает' if r['affordable'] else 'не хватает'})" for r in rewards] or ["- нет"]
    lines.append("Последние движения:")
    for h in points["history"][:10]:
        what = h["task_title"] or h["reward_title"] or "удалено"
        lines.append(f"- {h['amount']:+d} {h['reason']}: {what} ({h['created_at']} UTC)")
    return "\n".join(lines)


if __name__ == "__main__":
    server.run("stdio")
