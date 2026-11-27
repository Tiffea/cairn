import mimetypes
import uuid
from pathlib import Path

from flask import Blueprint, abort, current_app, request, send_file

from db import get_db

bp = Blueprint("materials", __name__, url_prefix="/api")

KINDS = ("folder", "link")
FIELDS = ("id", "milestone_id", "parent_id", "kind", "title", "url", "note", "tags", "mime", "size", "position",
          "created_at")

# Ветка материала: он и всё внутри (для удаления файлов с диска и проверки переноса)
SUBTREE_SQL = """
WITH RECURSIVE sub AS (
    SELECT * FROM materials WHERE id = ?
    UNION ALL
    SELECT m.* FROM materials m JOIN sub s ON m.parent_id = s.id
)
SELECT * FROM sub
"""


def bad_request(message):
    return {"error": message}, 400


# Папка для файлов — рядом с базой (в Docker это том /data)
def files_dir():
    folder = Path(current_app.config["DATABASE"]).parent / "files"
    folder.mkdir(exist_ok=True)
    return folder


def get_milestone(db, milestone_id):
    if not db.execute("SELECT 1 FROM tasks WHERE id = ? AND parent_id IS NULL", (milestone_id,)).fetchone():
        abort(404)


def get_material(db, material_id):
    row = db.execute("SELECT * FROM materials WHERE id = ?", (material_id,)).fetchone()
    if row is None:
        abort(404)
    return row


def public(row):
    return {key: row[key] for key in FIELDS}


# Родитель — папка того же milestone (или null — корень)
def check_parent(db, milestone_id, parent_id):
    if parent_id is None:
        return None
    if type(parent_id) is not int:
        return "parent_id должен быть числом или null"
    parent = db.execute("SELECT * FROM materials WHERE id = ?", (parent_id,)).fetchone()
    if parent is None or parent["milestone_id"] != milestone_id or parent["kind"] != "folder":
        return "родитель должен быть папкой этого milestone"
    return None


def next_position(db, milestone_id, parent_id):
    return db.execute("SELECT COALESCE(MAX(position) + 1, 0) FROM materials WHERE milestone_id = ? AND parent_id IS ?",
                      (milestone_id, parent_id)).fetchone()[0]


# Текстовые поля: строка или null
def check_text(data, keys):
    for key in keys:
        if key in data and data[key] is not None and not isinstance(data[key], str):
            return f"{key} должен быть строкой или null"
    return None


# Все материалы milestone плоским списком (дерево собирает интерфейс по parent_id)
@bp.get("/milestones/<int:milestone_id>/materials")
def list_materials(milestone_id):
    db = get_db()
    get_milestone(db, milestone_id)
    rows = db.execute("SELECT * FROM materials WHERE milestone_id = ? ORDER BY position, id", (milestone_id,))
    return [public(row) for row in rows]


# Новая папка или ссылка: {kind, title, url (у ссылки), note, tags, parent_id}
@bp.post("/milestones/<int:milestone_id>/materials")
def create_material(milestone_id):
    db = get_db()
    get_milestone(db, milestone_id)
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return bad_request("ожидается JSON-объект")
    kind = data.get("kind")
    if kind not in KINDS:
        return bad_request("kind должен быть folder или link (файлы — через /upload)")
    error = check_text(data, ("title", "url", "note", "tags")) or check_parent(db, milestone_id, data.get("parent_id"))
    if error:
        return bad_request(error)
    url = (data.get("url") or "").strip() or None
    if kind == "link" and not url:
        return bad_request("у ссылки нужен url")
    title = (data.get("title") or "").strip() or url
    if not title:
        return bad_request("title обязателен")
    parent_id = data.get("parent_id")
    with db:
        cur = db.execute(
            "INSERT INTO materials (milestone_id, parent_id, kind, title, url, note, tags, position) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (milestone_id, parent_id, kind, title, url if kind == "link" else None, data.get("note"), data.get("tags"),
             next_position(db, milestone_id, parent_id)))
    return public(get_material(db, cur.lastrowid)), 201


# Загрузить файлы (поле files, можно несколько) в папку parent_id (или в корень)
@bp.post("/milestones/<int:milestone_id>/materials/upload")
def upload_materials(milestone_id):
    db = get_db()
    get_milestone(db, milestone_id)
    raw_parent = request.form.get("parent_id")
    parent_id = int(raw_parent) if raw_parent and raw_parent.isdigit() else None
    error = check_parent(db, milestone_id, parent_id)
    if error:
        return bad_request(error)
    uploads = [f for f in request.files.getlist("files") if f.filename]
    if not uploads:
        return bad_request("пришли хотя бы один файл в поле files")
    created = []
    folder = files_dir()
    for upload in uploads:
        name = Path(upload.filename).name
        stored = f"{uuid.uuid4().hex}{Path(name).suffix.lower()}"
        path = folder / stored
        upload.save(path)
        mime = upload.mimetype or mimetypes.guess_type(name)[0] or "application/octet-stream"
        with db:
            cur = db.execute(
                "INSERT INTO materials (milestone_id, parent_id, kind, title, stored, mime, size, position) "
                "VALUES (?, ?, 'file', ?, ?, ?, ?, ?)",
                (milestone_id, parent_id, name, stored, mime, path.stat().st_size,
                 next_position(db, milestone_id, parent_id)))
        created.append(public(get_material(db, cur.lastrowid)))
    return created, 201


# Изменить: название, ссылку, заметку, теги; parent_id — перенести в другую папку (не внутрь себя)
@bp.patch("/materials/<int:material_id>")
def update_material(material_id):
    db = get_db()
    material = get_material(db, material_id)
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return bad_request("ожидается JSON-объект")
    error = check_text(data, ("title", "url", "note", "tags"))
    if error:
        return bad_request(error)
    if "title" in data and not (data["title"] or "").strip():
        return bad_request("title не может быть пустым")
    if "parent_id" in data:
        error = check_parent(db, material["milestone_id"], data["parent_id"])
        if error:
            return bad_request(error)
        inside = {row["id"] for row in db.execute(SUBTREE_SQL, (material_id,))}
        if data["parent_id"] in inside:
            return bad_request("нельзя перенести папку внутрь самой себя")
    with db:
        for key in ("title", "url", "note", "tags"):
            if key in data:
                value = data[key].strip() if isinstance(data[key], str) else None
                if key != "title":
                    value = value or None  # пустая строка — убрать
                db.execute(f"UPDATE materials SET {key} = ? WHERE id = ?", (value, material_id))
        if "parent_id" in data and data["parent_id"] != material["parent_id"]:
            db.execute("UPDATE materials SET parent_id = ?, position = ? WHERE id = ?",
                       (data["parent_id"], next_position(db, material["milestone_id"], data["parent_id"]), material_id))
    return public(get_material(db, material_id))


# Удалить вместе со всем внутри; файлы стираются с диска
@bp.delete("/materials/<int:material_id>")
def delete_material(material_id):
    db = get_db()
    get_material(db, material_id)
    rows = db.execute(SUBTREE_SQL, (material_id,)).fetchall()
    with db:
        db.execute("DELETE FROM materials WHERE id = ?", (material_id,))
    folder = files_dir()
    for row in rows:
        if row["stored"]:
            (folder / row["stored"]).unlink(missing_ok=True)
    return {"deleted": len(rows)}


# Открыть файл: прямо в браузере (картинка, PDF), имя — исходное
@bp.get("/materials/<int:material_id>/file")
def open_file(material_id):
    material = get_material(get_db(), material_id)
    if material["kind"] != "file":
        abort(404)
    path = files_dir() / material["stored"]
    if not path.exists():
        abort(404)
    return send_file(path, mimetype=material["mime"], download_name=material["title"],
                     as_attachment=request.args.get("download") == "1")
