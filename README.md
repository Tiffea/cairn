# Cairn

Личный трекер прогресса: большие цели (milestones) делятся на проекты, подпроекты и задачи, а прогресс заполняется шкалой, как в игре. Закрытые задачи кладут баллы в копилку milestone, на которые покупаются награды, которые задаёшь себе сам.

- **Список** — дерево задач со шкалами процентов, редактор с Markdown и чекбоксами.
- **Граф** в стиле Obsidian — живой, с подсветкой веток и фильтром по milestone.
- **Быстрое создание** — строка `Сдать CKA ! #kuber *4 :: сертификат на руках` создаёт задачу с приоритетом, родителем, оценкой и критерием готовности; `x5` — мультизадача «сделать 5 раз» со счётчиком и кнопкой «+1».
- **Материалы** — у каждого milestone свои папки со ссылками, файлами и картинками (миниатюры прямо в списке), заметками и тегами.
- **Канбан** — доска на каждый milestone: свои колонки с лимитами, карточки перетаскиваются, колонка «Готово» закрывает задачу.
- **Поиск** с фильтрами, **история** открытых задач, **копилка и награды**.
- **MCP-сервер** — Claude читает прогресс, добавляет, меняет, переносит и закрывает задачи.

Стек: Python, Flask, SQLite, чистый JavaScript, [vis-network](https://visjs.github.io/vis-network/), [Toast UI Editor](https://ui.toast.com/tui-editor). Внешних запросов нет — все библиотеки лежат в проекте.

## Запуск в Docker

Нужны Docker и Docker Compose.

```bash
git clone <адрес репозитория> cairn && cd cairn
cp .env.example .env        # поправь адрес, порт и папки
docker compose up -d --build
```

Откроется на `http://<CAIRN_BIND>:<CAIRN_PORT>` (по умолчанию `http://127.0.0.1:8000`).

Поднимаются два контейнера: `cairn` (сайт и API, `gunicorn`) и `backup` (копии базы по расписанию). Оба перезапускаются сами.

### Доступ только через Tailscale

Cairn не рассчитан на открытый интернет: в нём нет входа по паролю. Открой порт только на адресе Tailscale:

```bash
tailscale ip -4             # например 100.101.102.103
```

В `.env`:

```
CAIRN_BIND=100.101.102.103
```

Тогда сайт виден только устройствам в твоём tailnet (телефон, ноутбук), а из локальной сети и интернета — нет.

### Настройки (`.env`)

| Переменная | По умолчанию | Что это |
|---|---|---|
| `CAIRN_BIND` | `127.0.0.1` | на каком адресе слушать |
| `CAIRN_PORT` | `8000` | порт |
| `CAIRN_DATA_DIR` | `./data` | папка с базой `cairn.db` |
| `CAIRN_BACKUP_DIR` | `./backups` | папка для копий |
| `CAIRN_BACKUP_EVERY_HOURS` | `24` | как часто делать копию |
| `CAIRN_BACKUP_KEEP` | `14` | сколько последних копий хранить |

Контейнер работает от пользователя с uid 1000. Если папки `data` и `backups` создаёт другой пользователь, выдай права: `sudo chown -R 1000:1000 data backups`.

### Бэкап и восстановление

Копии появляются в `CAIRN_BACKUP_DIR` с именами вида `cairn-2026-11-26_030000.db`. Копия делается через API резервного копирования SQLite, поэтому она целая, даже если в этот момент кто-то закрывал задачу. Рядом — архив файлов материалов той же даты (`cairn-2026-11-26_030000-files.tar.gz`), если файлы есть; старые копии удаляются вместе со своими архивами.

Сделать копию прямо сейчас:

```bash
docker compose run --rm backup python backup.py
```

Скачать бэкап и восстановить из файла можно и в интерфейсе: **Настройки (S) → Данные**. Перед восстановлением текущая база копируется рядом с собой (`cairn.db.before-restore-<дата>`). В интерфейсе — только база; файлы материалов восстанавливаются из архива вручную (ниже).

Восстановить из копии вручную:

```bash
docker compose stop cairn
cp backups/cairn-2026-11-26_030000.db data/cairn.db
tar -xzf backups/cairn-2026-11-26_030000-files.tar.gz -C data   # файлы материалов, если архив есть
docker compose start cairn
```

### Обновление

```bash
git pull
docker compose up -d --build
```

База и файлы материалов (`data/files`) лежат в томе и при пересборке не трогаются. Новые колонки, если они появятся, добавляются в старую базу сами при запуске.

## MCP: доступ для Claude

`mcp_server.py` — небольшой MCP-сервер, который ходит в REST API Cairn. Запускается на той машине, где работает Claude (не обязательно на сервере Cairn):

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements-mcp.txt
claude mcp add cairn --transport stdio --scope user \
  -e CAIRN_API=http://<адрес Cairn>:8000 \
  -- "$PWD/.venv/bin/python" "$PWD/mcp_server.py"
```

Инструменты:
- задачи: `list_milestones`, `get_tree`, `find_tasks`, `due_tasks`, `add_task`, `update_task`, `move_task`, `close_task`, `reopen_task`, `add_repeat`, `delete_task`;
- канбан: `get_board`, `board_put`, `board_remove`, `board_column_add`, `board_column_update`, `board_column_delete`, `board_columns_order`;
- копилка: `list_rewards`, `reward_add`, `reward_update`, `reward_delete`, `reward_claim`.

## Разработка

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements-dev.txt
.venv/bin/flask --app app run --debug       # http://127.0.0.1:5000, перезапуск при изменениях
.venv/bin/pytest                            # тесты
```

`--debug` — только для разработки: при ошибке в браузере открывается консоль, через которую можно выполнять код.

Структура:

| Файл | Что внутри |
|---|---|
| `app.py`, `db.py`, `schema.sql` | приложение, подключение к SQLite, схема и миграции |
| `api.py`, `rewards_api.py`, `board.py`, `backup_api.py` | REST API задач, наград, канбана, бэкапа |
| `progress.py`, `points.py` | расчёт процентов, копилка баллов |
| `static/` | интерфейс: список, граф, редактор, поиск, панель |
| `mcp_server.py` | MCP-сервер |
| `backup.py` | бэкап базы |

## Горячие клавиши

`N` новая задача · `/` или `⌘K` поиск · `L` список · `G` граф · `K` канбан · `M` материалы · `S` настройки · `T` день/ночь · `[` или `⌘\` панель

## Лицензия

[MIT](LICENSE)
