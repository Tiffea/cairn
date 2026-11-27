import sqlite3
import tarfile

from backup import backup_once


# Копия базы и архив файлов материалов; старые копии удаляются вместе со своими архивами
def test_backup_with_files(tmp_path):
    data = tmp_path / "data"
    (data / "files").mkdir(parents=True)
    (data / "files" / "a.png").write_bytes(b"img")
    db = data / "cairn.db"
    conn = sqlite3.connect(db)
    conn.execute("CREATE TABLE t (x)")
    conn.commit()
    conn.close()
    dest = tmp_path / "backups"
    target = backup_once(db, dest, keep=1)
    archive = target.with_name(target.name.replace(".db", "-files.tar.gz"))
    with tarfile.open(archive) as tar:
        assert tar.getnames() == ["files", "files/a.png"]
    old = dest / "cairn-2000-01-01_000000.db"
    old.write_bytes(b"x")
    old.with_name("cairn-2000-01-01_000000-files.tar.gz").write_bytes(b"x")
    backup_once(db, dest, keep=1)
    assert not old.exists() and not old.with_name("cairn-2000-01-01_000000-files.tar.gz").exists()
