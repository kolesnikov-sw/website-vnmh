function showError(field, text) {
  document.getElementById(field.id + "-error").textContent = text;
  field.setAttribute("aria-invalid", String(text !== ""));
}

const catalogForm = document.getElementById("catalog-form");

if (catalogForm) {
  const search = document.getElementById("search");
  const genre = document.getElementById("genre");
  const priceFrom = document.getElementById("price-from");
  const priceTo = document.getElementById("price-to");
  const rating = document.getElementById("rating");
  const sort = document.getElementById("sort");
  const list = document.getElementById("catalog-list");
  const result = document.getElementById("catalog-result");
  const cards = [];

  function checkPrice(field) {
    if (field.validity.badInput) {
      showError(field, "Введите число.");
      return false;
    }
    if (field.value !== "" && (!Number.isFinite(Number(field.value)) || Number(field.value) < 0)) {
      showError(field, "Цена должна быть неотрицательным числом.");
      return false;
    }
    if (field.validity.stepMismatch) {
      showError(field, "Укажите цену в целых рублях.");
      return false;
    }
    showError(field, "");
    return true;
  }

  function showBooks(event) {
    if (event) {
      event.preventDefault();
    }
    let valid = true;
    showError(search, "");
    if (search.value.trim().length > 100) {
      showError(search, "Поисковый запрос должен быть не длиннее 100 символов.");
      valid = false;
    }
    if (!checkPrice(priceFrom)) {
      valid = false;
    }
    if (!checkPrice(priceTo)) {
      valid = false;
    }
    if (valid && priceFrom.value !== "" && priceTo.value !== "" && Number(priceFrom.value) > Number(priceTo.value)) {
      showError(priceTo, "Верхняя цена должна быть не меньше нижней.");
      valid = false;
    }
    if (!valid) {
      result.textContent = "Исправьте поля фильтра. Показаны предыдущие результаты.";
      catalogForm.querySelector('[aria-invalid="true"]').focus();
      return;
    }

    const text = search.value.trim().toLocaleLowerCase("ru");
    const newness = catalogForm.querySelector('input[name="newness"]:checked').value;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const startDate = new Date(today);
    if (newness === "month") {
      startDate.setDate(startDate.getDate() - 30);
    } else if (newness === "year") {
      startDate.setFullYear(startDate.getFullYear() - 1);
    } else if (newness === "five-years") {
      startDate.setFullYear(startDate.getFullYear() - 5);
    }

    let count = 0;
    for (const card of cards) {
      const title = card.querySelector("h3").textContent;
      const author = card.querySelector("p").textContent;
      const bookText = (title + " " + author).toLocaleLowerCase("ru");
      const price = Number(card.dataset.price);
      const date = new Date(card.dataset.date + "T00:00:00");
      let visible = bookText.includes(text);
      if (genre.value !== "" && card.dataset.genre !== genre.value) {
        visible = false;
      }
      if (priceFrom.value !== "" && price < Number(priceFrom.value)) {
        visible = false;
      }
      if (priceTo.value !== "" && price > Number(priceTo.value)) {
        visible = false;
      }
      if (rating.checked && Number(card.dataset.rating) < 4) {
        visible = false;
      }
      if (newness !== "all" && (date < startDate || date > today)) {
        visible = false;
      }
      card.hidden = !visible;
      if (visible) {
        count++;
      }
    }

    // Сортируется копия массива: исходный порядок нужен для сброса.
    const sortedCards = cards.slice();
    sortedCards.sort(function (a, b) {
      if (sort.value === "title") {
        return a.querySelector("h3").textContent.localeCompare(b.querySelector("h3").textContent, "ru");
      }
      if (sort.value === "cheap") {
        return Number(a.dataset.price) - Number(b.dataset.price);
      }
      if (sort.value === "expensive") {
        return Number(b.dataset.price) - Number(a.dataset.price);
      }
      return 0;
    });
    for (const card of sortedCards) {
      list.appendChild(card);
    }
    result.textContent = "Найдено книг: " + count + ".";
    document.getElementById("empty-result").hidden = count !== 0;
  }

  catalogForm.addEventListener("submit", showBooks);
  sort.addEventListener("change", showBooks);
  document.getElementById("clear-filters").addEventListener("click", function () {
    catalogForm.reset();
    showBooks();
  });

  const rateStatus = document.getElementById("rate-status");
  const loadButton = document.getElementById("load-rate");

  async function loadRate() {
    loadButton.disabled = true;
    rateStatus.textContent = "Загрузка курса евро…";
    for (const card of cards) {
      card.querySelector(".euro-price").hidden = true;
    }
    const controller = new AbortController();
    const timer = setTimeout(function () {
      controller.abort();
    }, 10000);

    try {
      const response = await fetch("https://www.cbr-xml-daily.ru/daily_json.js", {
        signal: controller.signal,
        cache: "no-store"
      });
      if (!response.ok) {
        throw new Error("Ошибка HTTP: " + response.status);
      }
      const data = await response.json();
      if (!data.Valute || !data.Valute.EUR) {
        throw new Error("В ответе нет евро.");
      }
      const euro = data.Valute.EUR;
      const date = new Date(data.Date);
      if (!Number.isFinite(euro.Value) || !Number.isFinite(euro.Nominal) || euro.Value <= 0 || euro.Nominal <= 0 || typeof data.Date !== "string" || Number.isNaN(date.getTime())) {
        throw new Error("Некорректный курс.");
      }
      const rate = euro.Value / euro.Nominal;
      rateStatus.textContent = "1 € = " + rate.toFixed(4).replace(".", ",") + " ₽. Дата курса: " + date.toLocaleDateString("ru-RU", { timeZone: "Europe/Moscow" }) + ".";
      for (const card of cards) {
        const price = Number(card.dataset.price) / rate;
        const euroPrice = card.querySelector(".euro-price");
        euroPrice.textContent = "Около " + price.toFixed(2).replace(".", ",") + " €";
        euroPrice.hidden = false;
      }
    } catch (error) {
      rateStatus.textContent = "Не удалось загрузить курс. Проверьте подключение и попробуйте ещё раз. Цены в рублях доступны.";
    } finally {
      clearTimeout(timer);
      // Пауза учитывает ограничение источника: не чаще запроса в секунду.
      setTimeout(function () {
        loadButton.disabled = false;
      }, 1100);
    }
  }

  loadButton.addEventListener("click", loadRate);
  async function loadCatalog() {
    try {
      const books = await api("/api/books");
      for (const book of books) {
        const card = createCard(book, true);
        list.appendChild(card);
        cards.push(card);
      }
      showBooks();
      loadRate();
    } catch (error) {
      result.textContent = error.message;
      rateStatus.textContent = "Курс будет доступен после загрузки каталога.";
    }
  }
  loadCatalog();
}

const feedbackForm = document.getElementById("feedback-form");

if (feedbackForm) {
  const name = document.getElementById("name");
  const email = document.getElementById("email");
  const message = document.getElementById("message");
  const feedbackResult = document.getElementById("feedback-result");

  feedbackForm.addEventListener("submit", async function (event) {
    event.preventDefault();
    feedbackResult.hidden = true;
    let valid = true;
    const nameText = name.value.trim();
    const emailText = email.value.trim();
    const messageText = message.value.trim();
    showError(name, "");
    showError(email, "");
    showError(message, "");

    if (nameText.length < 2 || nameText.length > 60) {
      showError(name, "Введите имя длиной от 2 до 60 символов.");
      valid = false;
    }
    if (emailText.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailText)) {
      showError(email, "Введите адрес почты, например name@mail.ru.");
      valid = false;
    }
    if (messageText.length < 10 || messageText.length > 1000) {
      showError(message, "Сообщение должно содержать от 10 до 1000 символов.");
      valid = false;
    }
    if (!valid) {
      feedbackForm.querySelector('[aria-invalid="true"]').focus();
      return;
    }

    const button = feedbackForm.querySelector("button");
    const status = document.getElementById("feedback-status");
    button.disabled = true;
    status.textContent = "Сохранение сообщения…";
    feedbackResult.hidden = false;
    for (const id of ["preview-name", "preview-email", "preview-message"]) {
      document.getElementById(id).textContent = "";
    }
    try {
      const data = await api("/api/messages", "POST", { name: nameText, email: emailText, message: messageText });
      status.textContent = data.message;
      document.getElementById("preview-name").textContent = "Имя: " + nameText;
      document.getElementById("preview-email").textContent = "Почта: " + emailText;
      document.getElementById("preview-message").textContent = "Сообщение: " + messageText;
      feedbackForm.reset();
    } catch (error) {
      status.textContent = error.message;
      if (error.field) {
        const field = feedbackForm.elements.namedItem(error.field);
        showError(field, error.message);
        field.focus();
      }
    } finally {
      button.disabled = false;
    }
  });

  feedbackForm.addEventListener("input", function (event) {
    showError(event.target, "");
    feedbackResult.hidden = true;
  });
}

let currentUser = null;

async function api(url, method = "GET", body) {
  const options = { method: method, credentials: "same-origin" };
  if (body !== undefined) {
    options.headers = { "Content-Type": "application/json" };
    options.body = JSON.stringify(body);
  }
  let response;
  try {
    response = await fetch(url, options);
  } catch (error) {
    throw new Error("Нет соединения с сервером. Проверьте подключение и обновите страницу.");
  }
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(typeof data.detail === "string" ? data.detail : data.detail.message);
    error.status = response.status;
    error.field = data.detail.field;
    throw error;
  }
  return data;
}

function updateAccount() {
  for (const link of document.querySelectorAll(".guest-link")) {
    link.hidden = currentUser !== null;
  }
  document.getElementById("profile-link").hidden = currentUser === null;
  document.getElementById("logout").hidden = currentUser === null;
  const name = document.getElementById("account-name");
  name.hidden = currentUser === null;
  name.textContent = currentUser ? currentUser.name : "";
  const profile = document.getElementById("profile");
  if (profile) {
    profile.hidden = currentUser === null;
    document.getElementById("auth-panel").hidden = currentUser !== null;
    document.getElementById("personal-status").textContent = currentUser ? "" : "Для сохранения книг войдите в аккаунт.";
    if (currentUser) {
      document.getElementById("profile-name").textContent = "Имя: " + currentUser.name;
      document.getElementById("profile-email").textContent = "Почта: " + currentUser.email;
    }
  }
}

async function loadUser() {
  try {
    currentUser = await api("/api/me");
  } catch (error) {
    if (error.status !== 401) {
      document.getElementById("account-status").textContent = error.message;
    }
  }
  updateAccount();
  if (currentUser && document.getElementById("profile")) {
    await loadCart();
    await loadLater();
  }
}

async function addBook(button, url, bookId, status) {
  button.disabled = true;
  status.textContent = "Сохранение…";
  try {
    const data = await api(url, "POST", { book_id: bookId });
    status.textContent = data.message;
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

function createCard(book, full) {
  const card = document.createElement("article");
  card.className = "book-card";
  card.dataset.price = book.price;
  card.dataset.genre = book.genre;
  card.dataset.rating = book.rating;
  card.dataset.date = book.received_at;
  card.innerHTML = `
    <img class="book-cover">
    <h3></h3>
    <p class="author"></p>
    <p class="genre note"></p>
    <p class="book-info note"></p>
    <p class="price"></p>
    <p class="euro-price" hidden></p>
    <a class="details-link">Подробнее</a>`;
  const cover = card.querySelector("img");
  cover.src = book.cover;
  cover.alt = "Обложка книги «" + book.title + "»";
  card.querySelector("h3").textContent = book.title;
  card.querySelector(".author").textContent = book.author;
  card.querySelector(".genre").textContent = book.genre;
  card.querySelector(".price").textContent = book.price + " ₽";
  card.querySelector("a").href = "book.html?id=" + book.id;
  if (full) {
    card.querySelector(".book-info").textContent = "Поступление: " + new Date(book.received_at + "T00:00:00").toLocaleDateString("ru-RU") + ". Рейтинг: " + book.rating + "/5.";
    const actions = document.createElement("div");
    actions.className = "book-actions";
    const cartButton = document.createElement("button");
    cartButton.type = "button";
    cartButton.textContent = "В корзину";
    const laterButton = document.createElement("button");
    laterButton.type = "button";
    laterButton.textContent = "Прочитать позже";
    const status = document.createElement("p");
    status.setAttribute("role", "status");
    cartButton.addEventListener("click", function () {
      addBook(cartButton, "/api/cart", book.id, status);
    });
    laterButton.addEventListener("click", function () {
      addBook(laterButton, "/api/read-later", book.id, status);
    });
    actions.append(cartButton, laterButton);
    card.append(actions, status);
  } else {
    card.querySelector(".genre").remove();
    card.querySelector(".book-info").remove();
  }
  return card;
}

async function loadHome() {
  const status = document.getElementById("selection-status");
  try {
    const books = await api("/api/books");
    const counts = {};
    const list = document.getElementById("selection-list");
    for (const book of books) {
      counts[book.genre] = (counts[book.genre] || 0) + 1;
      if (book.featured) {
        list.appendChild(createCard(book, false));
      }
    }
    const categories = document.getElementById("categories");
    categories.replaceChildren();
    for (const genre in counts) {
      const item = document.createElement("li");
      item.textContent = genre + " (" + counts[genre] + ")";
      categories.appendChild(item);
    }
    const week = books[0];
    document.getElementById("week-title").textContent = week.title;
    document.getElementById("week-title").href = "book.html?id=" + week.id;
    document.getElementById("week-author").textContent = week.author;
    status.textContent = "";
  } catch (error) {
    status.textContent = error.message;
    document.getElementById("categories").textContent = "Не удалось загрузить категории.";
    document.getElementById("week-title").textContent = "Открыть книгу недели";
  }
}

async function loadBook() {
  const status = document.getElementById("book-status");
  const params = new URLSearchParams(window.location.search);
  const id = params.get("id") || "1";
  try {
    const book = await api("/api/books/" + encodeURIComponent(id));
    document.getElementById("detail-title").textContent = book.title;
    document.title = book.title + " — Александрийка";
    const cover = document.getElementById("detail-cover");
    cover.src = book.cover;
    cover.alt = "Обложка книги «" + book.title + "»";
    document.getElementById("detail-author").textContent = "Автор: " + book.author;
    document.getElementById("detail-genre").textContent = "Жанр: " + book.genre;
    document.getElementById("detail-description").textContent = book.description;
    document.getElementById("detail-price").textContent = "Цена: " + book.price + " ₽";
    const characteristics = document.getElementById("detail-characteristics");
    for (const text of book.characteristics.split("\n")) {
      const item = document.createElement("li");
      item.textContent = text;
      characteristics.appendChild(item);
    }
    const actionStatus = document.getElementById("detail-action-status");
    const cartButton = document.getElementById("detail-cart");
    const laterButton = document.getElementById("detail-later");
    cartButton.addEventListener("click", function () {
      addBook(cartButton, "/api/cart", book.id, actionStatus);
    });
    laterButton.addEventListener("click", function () {
      addBook(laterButton, "/api/read-later", book.id, actionStatus);
    });
    document.getElementById("book-detail").hidden = false;
    status.textContent = "";
  } catch (error) {
    status.textContent = error.message;
  }
}

function setupAuthForm(id, url) {
  const form = document.getElementById(id + "-form");
  const status = document.getElementById(id + "-status");
  form.addEventListener("submit", async function (event) {
    event.preventDefault();
    status.textContent = "";
    let valid = true;
    const email = form.elements.namedItem("email");
    const password = form.elements.namedItem("password");
    const data = { email: email.value.trim(), password: password.value };
    for (const field of form.querySelectorAll("input")) {
      showError(field, "");
    }
    if (id === "register") {
      const name = form.elements.namedItem("name");
      data.name = name.value.trim();
      if (data.name.length < 2 || data.name.length > 60) {
        showError(name, "Введите имя длиной от 2 до 60 символов.");
        valid = false;
      }
    }
    if (data.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) {
      showError(email, "Введите правильный адрес почты.");
      valid = false;
    }
    if (data.password.length < (id === "register" ? 8 : 1) || data.password.length > 128) {
      showError(password, id === "register" ? "Пароль должен содержать от 8 до 128 символов." : "Введите пароль.");
      valid = false;
    }
    if (!valid) {
      form.querySelector('[aria-invalid="true"]').focus();
      return;
    }
    const button = form.querySelector("button");
    button.disabled = true;
    status.textContent = "Подождите…";
    try {
      const result = await api(url, "POST", data);
      form.reset();
      if (id === "register") {
        status.textContent = result.message;
        document.getElementById("login-email").value = data.email;
        document.getElementById("login-password").focus();
      } else {
        currentUser = result;
        status.textContent = "";
        document.getElementById("account-status").textContent = "";
        updateAccount();
        await loadCart();
        await loadLater();
        window.location.hash = "profile";
      }
    } catch (error) {
      status.textContent = error.message;
      if (error.field) {
        const field = form.elements.namedItem(error.field);
        showError(field, error.message);
        field.focus();
      }
    } finally {
      button.disabled = false;
    }
  });
  form.addEventListener("input", function (event) {
    if (event.target.tagName === "INPUT") {
      showError(event.target, "");
    }
    status.textContent = "";
  });
}

async function loadCart() {
  const list = document.getElementById("cart-list");
  const status = document.getElementById("cart-status");
  status.textContent = "Загрузка корзины…";
  try {
    const data = await api("/api/cart");
    list.replaceChildren();
    for (const book of data.items) {
      const item = document.createElement("article");
      item.className = "cart-item";
      item.innerHTML = `
        <img class="cart-cover">
        <div>
          <h3><a></a></h3>
          <p class="cart-author"></p>
          <p class="cart-price"></p>
          <p class="cart-subtotal"></p>
          <label>Количество экземпляров</label>
          <input class="quantity" type="number" min="1" max="99" step="1">
          <div class="book-actions">
            <button class="save-quantity" type="button">Изменить</button>
            <button class="remove-book" type="button">Удалить</button>
          </div>
          <p class="item-status" role="status"></p>
        </div>`;
      item.querySelector("img").src = book.cover;
      item.querySelector("img").alt = "Обложка книги «" + book.title + "»";
      item.querySelector("a").href = "book.html?id=" + book.id;
      item.querySelector("a").textContent = book.title;
      item.querySelector(".cart-author").textContent = book.author;
      item.querySelector(".cart-price").textContent = "Цена за экземпляр: " + book.price + " ₽";
      item.querySelector(".cart-subtotal").textContent = "Сумма: " + book.subtotal + " ₽";
      const quantity = item.querySelector("input");
      quantity.id = "quantity-" + book.id;
      quantity.value = book.quantity;
      item.querySelector("label").htmlFor = quantity.id;
      const itemStatus = item.querySelector(".item-status");
      const save = item.querySelector(".save-quantity");
      save.addEventListener("click", async function () {
        if (!quantity.checkValidity() || quantity.value === "") {
          itemStatus.textContent = "Укажите целое количество от 1 до 99.";
          quantity.focus();
          return;
        }
        save.disabled = true;
        try {
          await api("/api/cart/" + book.id, "PUT", { quantity: Number(quantity.value) });
          await loadCart();
        } catch (error) {
          itemStatus.textContent = error.message;
        } finally {
          save.disabled = false;
        }
      });
      const remove = item.querySelector(".remove-book");
      remove.addEventListener("click", async function () {
        remove.disabled = true;
        try {
          await api("/api/cart/" + book.id, "DELETE");
          await loadCart();
        } catch (error) {
          itemStatus.textContent = error.message;
        } finally {
          remove.disabled = false;
        }
      });
      list.appendChild(item);
    }
    document.getElementById("cart-total").textContent = "Итого: " + data.total + " ₽";
    status.textContent = data.items.length === 0 ? "Корзина пуста. Выберите книги в каталоге." : "";
  } catch (error) {
    status.textContent = error.message;
  }
}

async function loadLater() {
  const list = document.getElementById("later-list");
  const status = document.getElementById("later-status");
  status.textContent = "Загрузка списка…";
  try {
    const books = await api("/api/read-later");
    list.replaceChildren();
    for (const book of books) {
      const card = createCard(book, false);
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "Убрать из списка";
      const itemStatus = document.createElement("p");
      itemStatus.setAttribute("role", "status");
      remove.addEventListener("click", async function () {
        remove.disabled = true;
        try {
          await api("/api/read-later/" + book.id, "DELETE");
          await loadLater();
        } catch (error) {
          itemStatus.textContent = error.message;
        } finally {
          remove.disabled = false;
        }
      });
      card.append(remove, itemStatus);
      list.appendChild(card);
    }
    status.textContent = books.length === 0 ? "Список пока пуст." : "";
  } catch (error) {
    status.textContent = error.message;
  }
}

if (document.getElementById("selection-list")) {
  loadHome();
}
if (document.getElementById("book-detail")) {
  loadBook();
}
if (document.getElementById("auth-panel")) {
  setupAuthForm("login", "/api/login");
  setupAuthForm("register", "/api/register");
}
document.getElementById("logout").addEventListener("click", async function () {
  try {
    await api("/api/logout", "POST");
    window.location.href = "cart.html";
  } catch (error) {
    document.getElementById("account-status").textContent = error.message;
  }
});
loadUser();
