import io
import os
import sqlite3
import tempfile
from datetime import datetime
from pathlib import Path

from flask import Blueprint, current_app, request, send_file

from db import get_db, init_db

bp = Blueprint("backup", __name__, url_prefix="/api")

SQLITE_HEADER = b"SQLite format 3\x00"


# Скачать бэкап: целая копия базы через API резервного копирования SQLite (данные не рвутся,
# даже если в этот момент что-то записывается)
@bp.get("/backup")
def download_backup():
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "backup.db"
        target = sqlite3.connect(path)
        get_db().backup(target)
        target.close()
        data = path.read_bytes()
    name = f"cairn-{datetime.now():%Y-%m-%d_%H%M%S}.db"
    return send_file(io.BytesIO(data), as_attachment=True, download_name=name,
                     mimetype="application/vnd.sqlite3")


# Проверить загруженный файл: это база SQLite, она целая и в ней есть задачи Cairn
def check_backup(path):
    with open(path, "rb") as f:
        if f.read(16) != SQLITE_HEADER:
            return "это не файл базы SQLite"
    try:
        conn = sqlite3.connect(path)
        try:
            if conn.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                return "файл базы повреждён"
            if not conn.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'tasks'").fetchone():
                return "в файле нет таблицы задач — это не бэкап Cairn"
        finally:
            conn.close()
    except sqlite3.DatabaseError as err:
        return f"не удалось прочитать базу: {err}"
    return None


# Восстановить из бэкапа: текущая база сначала копируется рядом (*.before-restore-<дата>),
# потом её содержимое заменяется файлом; старые бэкапы дополняются миграциями
@bp.post("/restore")
def restore_backup():
    upload = request.files.get("file")
    if upload is None:
        return {"error": "пришли файл бэкапа в поле file"}, 400
    fd, tmp = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    try:
        upload.save(tmp)
        error = check_backup(tmp)
        if error:
            return {"error": error}, 400

        db = get_db()
        current = Path(current_app.config["DATABASE"])
        safety = current.with_name(f"{current.name}.before-restore-{datetime.now():%Y%m%d-%H%M%S}")
        copy = sqlite3.connect(safety)
        db.backup(copy)
        copy.close()

        source = sqlite3.connect(tmp)
        source.backup(db)
        source.close()
        db.execute("PRAGMA foreign_keys = ON")
        init_db()
    finally:
        os.remove(tmp)

    counts = {table: db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
              for table in ("tasks", "rewards", "points")}
    return {"restored": counts, "safety_copy": safety.name}
