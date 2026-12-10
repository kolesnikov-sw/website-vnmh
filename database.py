import json
import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path


ROOT = Path(__file__).resolve().parent
DB_FILE = Path(os.getenv("DB_PATH", str(ROOT / "data" / "shop.db")))


@contextmanager
def get_db():
    db = sqlite3.connect(DB_FILE)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    try:
        with db:
            yield db
    finally:
        db.close()


def init_db():
    DB_FILE.parent.mkdir(parents=True, exist_ok=True)
    books = json.loads((ROOT / "books.json").read_text(encoding="utf-8"))
    with get_db() as db:
        db.executescript((ROOT / "schema.sql").read_text(encoding="utf-8"))
        for book in books:
            db.execute(
                """INSERT OR IGNORE INTO books
                   (id, title, author, genre, price, cover, description,
                    characteristics, received_at, rating, featured)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (book["id"], book["title"], book["author"], book["genre"],
                 book["price"], book["cover"], book["description"],
                 book["characteristics"], book["received_at"],
                 book["rating"], book["featured"])
            )


if __name__ == "__main__":
    init_db()
    print("База данных готова:", DB_FILE)
