import os
from pathlib import Path

from flask import Flask

import api
import backup_api
import board
import db
import materials_api
import rewards_api


# Собрать приложение; путь к базе: аргумент → CAIRN_DB → cairn.db рядом с кодом
def create_app(database=None):
    app = Flask(__name__)
    app.config["DATABASE"] = database or os.environ.get(
        "CAIRN_DB", Path(__file__).parent / "cairn.db")
    db.init_app(app)
    app.register_blueprint(api.bp)
    app.register_blueprint(rewards_api.bp)
    app.register_blueprint(board.bp)
    app.register_blueprint(backup_api.bp)
    app.register_blueprint(materials_api.bp)
    # Файл бэкапа при восстановлении — не больше 64 МБ
    app.config["MAX_CONTENT_LENGTH"] = 64 * 1024 * 1024

    # Браузер перед каждым использованием сверяется с сервером (ответ 304, если не изменилось) —
    # после обновления сразу видна новая версия, без ⌘⇧R
    @app.after_request
    def revalidate(response):
        response.cache_control.no_cache = True
        return response

    # Главная страница — интерфейс из static/
    @app.get("/")
    def index():
        return app.send_static_file("index.html")

    # PWA: манифест (установка на домашний экран) и service worker — с корня сайта, чтобы он охватывал все страницы
    @app.get("/manifest.webmanifest")
    def manifest():
        return app.send_static_file("manifest.webmanifest"), {"Content-Type": "application/manifest+json"}

    @app.get("/sw.js")
    def service_worker():
        return app.send_static_file("sw.js"), {"Content-Type": "text/javascript", "Service-Worker-Allowed": "/"}

    return app
