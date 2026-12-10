import os
import re
import secrets
import sqlite3
import time
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from pwdlib import PasswordHash

from database import ROOT, get_db, init_db


password_hash = PasswordHash.recommended()
SESSION_TIME = 7 * 24 * 60 * 60
COOKIE_SECURE = os.getenv("COOKIE_SECURE", "0") == "1"


@asynccontextmanager
async def lifespan(app):
    init_db()
    yield


app = FastAPI(title="Александрийка", lifespan=lifespan)


class RegisterData(BaseModel):
    name: str
    email: str
    password: str


class LoginData(BaseModel):
    email: str
    password: str


class BookData(BaseModel):
    book_id: int = Field(gt=0, strict=True)


class CartData(BookData):
    quantity: int = Field(default=1, ge=1, le=99, strict=True)


class QuantityData(BaseModel):
    quantity: int = Field(ge=1, le=99, strict=True)


class MessageData(BaseModel):
    name: str
    email: str
    message: str


@app.exception_handler(RequestValidationError)
async def invalid_request(request, error):
    return JSONResponse(
        status_code=422,
        content={"detail": "Проверьте типы и значения полей запроса."}
    )


def field_error(field, message):
    raise HTTPException(422, detail={"field": field, "message": message})


def check_email(email):
    email = email.strip().casefold()
    if len(email) > 254 or not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email):
        field_error("email", "Введите адрес почты, например name@mail.ru.")
    return email


def check_name(name):
    name = name.strip()
    if len(name) < 2 or len(name) > 60:
        field_error("name", "Введите имя длиной от 2 до 60 символов.")
    return name


def current_user(request: Request):
    token = request.cookies.get("session")
    with get_db() as db:
        user = db.execute(
            """SELECT users.id, users.name, users.email
               FROM users JOIN sessions ON users.id = sessions.user_id
               WHERE sessions.token = ? AND sessions.expires_at > ?""",
            (token, int(time.time()))
        ).fetchone()
    if user is None:
        raise HTTPException(401, "Войдите в аккаунт на странице корзины.")
    return dict(user)


@app.get("/api/books")
def get_books():
    with get_db() as db:
        rows = db.execute("SELECT * FROM books ORDER BY id").fetchall()
    return [dict(row) for row in rows]


@app.get("/api/books/{book_id}")
def get_book(book_id: int):
    with get_db() as db:
        book = db.execute("SELECT * FROM books WHERE id = ?", (book_id,)).fetchone()
    if book is None:
        raise HTTPException(404, "Книга не найдена.")
    return dict(book)


@app.post("/api/register", status_code=201)
def register(data: RegisterData):
    name = check_name(data.name)
    email = check_email(data.email)
    if len(data.password) < 8 or len(data.password) > 128:
        field_error("password", "Пароль должен содержать от 8 до 128 символов.")
    hashed = password_hash.hash(data.password)
    try:
        with get_db() as db:
            db.execute(
                "INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)",
                (name, email, hashed)
            )
    except sqlite3.IntegrityError:
        raise HTTPException(409, detail={"field": "email", "message": "Эта почта уже зарегистрирована."})
    return {"message": "Регистрация завершена. Теперь войдите в аккаунт."}


@app.post("/api/login")
def login(data: LoginData, request: Request, response: Response):
    email = check_email(data.email)
    if not data.password or len(data.password) > 128:
        field_error("password", "Введите пароль длиной до 128 символов.")
    with get_db() as db:
        user = db.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
    if user is None or not password_hash.verify(data.password, user["password_hash"]):
        raise HTTPException(401, "Неверная почта или пароль.")
    token = secrets.token_urlsafe(32)
    now = int(time.time())
    with get_db() as db:
        db.execute("DELETE FROM sessions WHERE expires_at <= ? OR token = ?", (now, request.cookies.get("session")))
        db.execute(
            "INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)",
            (token, user["id"], now + SESSION_TIME)
        )
    response.set_cookie("session", token, max_age=SESSION_TIME,
                        httponly=True, secure=COOKIE_SECURE, samesite="lax")
    response.headers["Cache-Control"] = "no-store"
    return {"id": user["id"], "name": user["name"], "email": user["email"]}


@app.post("/api/logout")
def logout(request: Request, response: Response):
    with get_db() as db:
        db.execute("DELETE FROM sessions WHERE token = ?", (request.cookies.get("session"),))
    response.delete_cookie("session", httponly=True, secure=COOKIE_SECURE, samesite="lax")
    return {"message": "Вы вышли из аккаунта."}


@app.get("/api/me")
def profile(response: Response, user=Depends(current_user)):
    response.headers["Cache-Control"] = "no-store"
    return user


@app.get("/api/cart")
def get_cart(response: Response, user=Depends(current_user)):
    with get_db() as db:
        rows = db.execute(
            """SELECT books.*, cart_items.quantity
               FROM cart_items JOIN books ON books.id = cart_items.book_id
               WHERE cart_items.user_id = ? ORDER BY books.id""",
            (user["id"],)
        ).fetchall()
    items = []
    total = 0
    for row in rows:
        item = dict(row)
        item["subtotal"] = item["price"] * item["quantity"]
        total += item["subtotal"]
        items.append(item)
    response.headers["Cache-Control"] = "no-store"
    return {"items": items, "total": total}


@app.post("/api/cart")
def add_to_cart(data: CartData, user=Depends(current_user)):
    get_book(data.book_id)
    try:
        with get_db() as db:
            db.execute(
                """INSERT INTO cart_items (user_id, book_id, quantity) VALUES (?, ?, ?)
                   ON CONFLICT(user_id, book_id)
                   DO UPDATE SET quantity = cart_items.quantity + excluded.quantity""",
                (user["id"], data.book_id, data.quantity)
            )
    except sqlite3.IntegrityError:
        raise HTTPException(422, "В одной позиции может быть не больше 99 экземпляров.")
    return {"message": "Книга добавлена в корзину."}


@app.put("/api/cart/{book_id}")
def change_quantity(book_id: int, data: QuantityData, user=Depends(current_user)):
    with get_db() as db:
        result = db.execute(
            "UPDATE cart_items SET quantity = ? WHERE user_id = ? AND book_id = ?",
            (data.quantity, user["id"], book_id)
        )
        if result.rowcount == 0:
            raise HTTPException(404, "Книга не найдена в вашей корзине.")
    return {"message": "Количество изменено."}


@app.delete("/api/cart/{book_id}")
def remove_from_cart(book_id: int, user=Depends(current_user)):
    with get_db() as db:
        result = db.execute("DELETE FROM cart_items WHERE user_id = ? AND book_id = ?", (user["id"], book_id))
        if result.rowcount == 0:
            raise HTTPException(404, "Книга не найдена в вашей корзине.")
    return {"message": "Книга удалена из корзины."}


@app.get("/api/read-later")
def get_read_later(response: Response, user=Depends(current_user)):
    with get_db() as db:
        rows = db.execute(
            """SELECT books.* FROM read_later JOIN books ON books.id = read_later.book_id
               WHERE read_later.user_id = ? ORDER BY books.id""",
            (user["id"],)
        ).fetchall()
    response.headers["Cache-Control"] = "no-store"
    return [dict(row) for row in rows]


@app.post("/api/read-later")
def add_read_later(data: BookData, user=Depends(current_user)):
    get_book(data.book_id)
    with get_db() as db:
        result = db.execute("INSERT OR IGNORE INTO read_later (user_id, book_id) VALUES (?, ?)", (user["id"], data.book_id))
    if result.rowcount == 0:
        return {"message": "Эта книга уже есть в списке «Прочитать позже»."}
    return {"message": "Книга добавлена в список «Прочитать позже»."}


@app.delete("/api/read-later/{book_id}")
def remove_read_later(book_id: int, user=Depends(current_user)):
    with get_db() as db:
        result = db.execute("DELETE FROM read_later WHERE user_id = ? AND book_id = ?", (user["id"], book_id))
        if result.rowcount == 0:
            raise HTTPException(404, "Книга не найдена в вашем списке.")
    return {"message": "Книга удалена из списка."}


@app.post("/api/messages", status_code=201)
def add_message(data: MessageData):
    name = check_name(data.name)
    email = check_email(data.email)
    message = data.message.strip()
    if len(message) < 10 or len(message) > 1000:
        field_error("message", "Сообщение должно содержать от 10 до 1000 символов.")
    with get_db() as db:
        db.execute("INSERT INTO messages (name, email, message) VALUES (?, ?, ?)", (name, email, message))
    return {"message": "Сообщение сохранено. Спасибо за обращение!"}


@app.get("/", include_in_schema=False)
def home_page():
    return FileResponse(ROOT / "index.html")


@app.get("/{page}.html", include_in_schema=False)
def html_page(page: str):
    if page not in ("index", "catalog", "book", "cart", "contacts"):
        raise HTTPException(404, "Страница не найдена.")
    return FileResponse(ROOT / (page + ".html"))


@app.get("/style.css", include_in_schema=False)
def stylesheet():
    return FileResponse(ROOT / "style.css")


@app.get("/script.js", include_in_schema=False)
def javascript():
    return FileResponse(ROOT / "script.js", media_type="text/javascript")


app.mount("/images", StaticFiles(directory=ROOT / "images"), name="images")
