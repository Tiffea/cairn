import os
from pathlib import Path

from flask import Flask

import api
import db


# Собрать приложение; путь к базе: аргумент → CAIRN_DB → cairn.db рядом с кодом
def create_app(database=None):
    app = Flask(__name__)
    app.config["DATABASE"] = database or os.environ.get(
        "CAIRN_DB", Path(__file__).parent / "cairn.db")
    db.init_app(app)
    app.register_blueprint(api.bp)

    # Главная страница — интерфейс из static/
    @app.get("/")
    def index():
        return app.send_static_file("index.html")

    return app
