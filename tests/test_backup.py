import sqlite3

from backup import backup_once


# Копия содержит данные; старые копии сверх keep удаляются
def test_backup_and_rotation(tmp_path, monkeypatch):
    db = tmp_path / "cairn.db"
    conn = sqlite3.connect(db)
    conn.execute("CREATE TABLE tasks (id INTEGER PRIMARY KEY, title TEXT)")
    conn.execute("INSERT INTO tasks (title) VALUES ('Linux')")
    conn.commit()
    conn.close()

    dest = tmp_path / "backups"
    for i in range(3):
        (dest).mkdir(exist_ok=True)
        (dest / f"cairn-2020-01-0{i + 1}_000000.db").write_bytes(b"old")
    target = backup_once(db, dest, keep=2)

    copy = sqlite3.connect(target)
    assert copy.execute("SELECT title FROM tasks").fetchone()[0] == "Linux"
    copy.close()
    assert sorted(p.name for p in dest.iterdir()) == ["cairn-2020-01-03_000000.db", target.name]


# Базы ещё нет — копия не создаётся, ошибки нет
def test_backup_missing_db(tmp_path):
    assert backup_once(tmp_path / "nope.db", tmp_path / "b", keep=3) is None
