import os
from pathlib import Path

from flask import Flask

import db

# Приложение и путь к базе (CAIRN_DB переопределяет, по умолчанию — cairn.db рядом с кодом)
app = Flask(__name__)
app.config["DATABASE"] = os.environ.get("CAIRN_DB", Path(__file__).parent / "cairn.db")
db.init_app(app)


# Проверка, что сервер жив
@app.get("/api/health")
def health():
    return {"status": "ok"}
