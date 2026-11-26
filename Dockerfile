FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    CAIRN_DB=/data/cairn.db

WORKDIR /app

# Зависимости отдельным слоем — пересобираются, только когда меняется requirements.txt
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app.py api.py rewards_api.py db.py points.py progress.py schema.sql backup.py ./
COPY static ./static

# Не root: база и бэкапы принадлежат пользователю с uid 1000
RUN useradd --uid 1000 --create-home cairn && mkdir -p /data /backups && chown cairn /data /backups
USER cairn

EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health')" || exit 1

CMD ["gunicorn", "--workers", "2", "--bind", "0.0.0.0:8000", "--access-logfile", "-", "app:create_app()"]
