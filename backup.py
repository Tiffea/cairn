import argparse
import os
import sqlite3
import tarfile
import time
from datetime import datetime, timezone
from pathlib import Path


# Копия базы через API резервного копирования SQLite — безопасно, даже пока сервер пишет;
# старые копии сверх keep удаляются
def backup_once(db, dest_dir, keep):
    db, dest_dir = Path(db), Path(dest_dir)
    if not db.exists():
        print(f"backup: базы {db} ещё нет, пропуск", flush=True)
        return None
    dest_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%d_%H%M%S")
    target = dest_dir / f"cairn-{stamp}.db"
    src = sqlite3.connect(db)
    dst = sqlite3.connect(target)
    with dst:
        src.backup(dst)
    src.close()
    dst.close()
    # Файлы материалов (папка files рядом с базой) — архивом с той же датой
    files = db.parent / "files"
    if files.is_dir() and any(files.iterdir()):
        with tarfile.open(dest_dir / f"cairn-{stamp}-files.tar.gz", "w:gz") as tar:
            tar.add(files, arcname="files")
    copies = sorted(dest_dir.glob("cairn-*.db"))
    for old in copies[:-keep]:
        old.unlink()
        old.with_name(old.name.replace(".db", "-files.tar.gz")).unlink(missing_ok=True)
    print(f"backup: {target.name} (хранится копий: {min(len(copies), keep)})", flush=True)
    return target


# Запуск: один раз или по кругу раз в N часов; настройки — флагами или переменными окружения
def main():
    parser = argparse.ArgumentParser(description="Бэкап базы Cairn")
    parser.add_argument("--db", default=os.environ.get("CAIRN_DB", "/data/cairn.db"))
    parser.add_argument("--dest", default=os.environ.get("CAIRN_BACKUP_DIR", "/backups"))
    parser.add_argument("--keep", type=int, default=int(os.environ.get("CAIRN_BACKUP_KEEP", 14)))
    parser.add_argument("--every-hours", type=float,
                        default=float(os.environ.get("CAIRN_BACKUP_EVERY_HOURS", 24)))
    parser.add_argument("--loop", action="store_true", help="повторять раз в --every-hours")
    args = parser.parse_args()

    while True:
        try:
            backup_once(args.db, args.dest, args.keep)
        except Exception as err:
            print(f"backup: ошибка: {err}", flush=True)
        if not args.loop:
            break
        time.sleep(args.every_hours * 3600)


if __name__ == "__main__":
    main()
