// Конфигурация
const API_URL = "https://api.advocate-letyagina.ru/api/feedback"; // Замените на реальный URL сервера

// Получаем элементы модального окна и кнопки
const modal = document.getElementById("feedbackModal");
const openModalButtons = document.querySelectorAll(".open-modal-btn");
const closeBtn = document.getElementById("closeModalBtn");
const form = document.getElementById("feedbackForm");

// Элементы для попапа
const toast = document.getElementById("successToast");
const closeToastBtn = document.getElementById("closeToastBtn");

// Функция открытия модального окна
function openModal() {
  modal.classList.add("show");
  document.body.style.overflow = "hidden";
}

// Функция закрытия модального окна
function closeModal() {
  modal.classList.remove("show");
  document.body.style.overflow = "";
}

// Функция показа попапа
function showToast() {
  toast.classList.add("show");

  setTimeout(function () {
    toast.classList.remove("show");
  }, 5000);
}

// Функция показа ошибки (новое)
function showErrorToast(message) {
  // Можно добавить отдельный попап для ошибок
  alert("Ошибка: " + message);
}

// Функция скрытия попапа
function hideToast() {
  toast.classList.remove("show");
}

// Функция отправки данных на сервер
async function sendFeedbackToServer(formData) {
  try {
    const response = await fetch(API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(formData),
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.message || "Ошибка при отправке");
    }

    return { success: true, data };
  } catch (error) {
    console.error("Ошибка отправки:", error);
    return { success: false, error: error.message };
  }
}

// Открытие по клику на кнопку
openModalButtons.forEach((btn) => {
  btn.addEventListener("click", openModal);
});

// Закрытие по клику на крестик
closeBtn.addEventListener("click", closeModal);

// Закрытие по клику вне модального окна
modal.addEventListener("click", function (event) {
  if (event.target === modal) {
    closeModal();
  }
});

// Закрытие по нажатию клавиши Escape
document.addEventListener("keydown", function (event) {
  if (event.key === "Escape" && modal.classList.contains("show")) {
    closeModal();
  }
});

// Закрытие попапа по клику на крестик
closeToastBtn.addEventListener("click", hideToast);

// Обработка отправки формы
form.addEventListener("submit", async function (event) {
  event.preventDefault();

  // Блокируем кнопку отправки, чтобы не было двойной отправки
  const submitButton = form.querySelector('button[type="submit"]');
  const originalText = submitButton.innerHTML;
  submitButton.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Отправка...';
  submitButton.disabled = true;

  // Получаем значения полей
  const formData = {
    name: document.getElementById("name").value,
    phone: document.getElementById("phone").value,
    message: document.getElementById("message").value,
  };

  // Отправляем на сервер
  const result = await sendFeedbackToServer(formData);

  // Возвращаем кнопку в исходное состояние
  submitButton.innerHTML = originalText;
  submitButton.disabled = false;

  if (result.success) {
    // Очищаем форму
    form.reset();

    // Закрываем модальное окно
    closeModal();

    // Показываем попап об успешной отправке
    showToast();

    console.log("Заявка успешно отправлена:", result.data);
  } else {
    // Показываем ошибку
    showErrorToast(
      result.error || "Не удалось отправить заявку. Попробуйте позже.",
    );
  }
});

// ========== Скачивание материалов ==========
document.querySelectorAll(".download-material-btn").forEach((btn) => {
  btn.addEventListener("click", function () {
    const file = this.dataset.file;

    // Трекинг скачивания
    fetch("https://api.advocate-letyagina.ru/api/downloads", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ file }),
    }).catch(() => {});

    // Скачивание файла
    const link = document.createElement("a");
    link.href = "/files/" + file;
    link.download = file;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  });
});

// ========== Кнопка «Наверх» ==========
// Создаём кнопку динамически и добавляем в body
const scrollTopBtn = document.createElement("button");
scrollTopBtn.className = "scroll-top-btn";
scrollTopBtn.setAttribute("aria-label", "Наверх");
scrollTopBtn.innerHTML = '<i class="fas fa-chevron-up"></i>';
document.body.appendChild(scrollTopBtn);

// Показываем кнопку после прокрутки 400px
window.addEventListener(
  "scroll",
  function () {
    if (window.scrollY > 400) {
      scrollTopBtn.classList.add("visible");
    } else {
      scrollTopBtn.classList.remove("visible");
    }
  },
  { passive: true },
);

// Плавный скролл наверх по клику
scrollTopBtn.addEventListener("click", function () {
  window.scrollTo({ top: 0, behavior: "smooth" });
});

// ========== Боковая панель контактов ==========
const contactSidebar = document.getElementById("contactSidebar");
const contactSidebarTab = document.getElementById("contactSidebarTab");

if (contactSidebar && contactSidebarTab) {
  // Открыть/закрыть панель по клику на вкладку
  contactSidebarTab.addEventListener("click", function (e) {
    e.stopPropagation();
    contactSidebar.classList.toggle("open");
  });

  // Закрыть при клике вне панели
  document.addEventListener("click", function (e) {
    if (!contactSidebar.contains(e.target)) {
      contactSidebar.classList.remove("open");
    }
  });

  // Закрыть по нажатию Escape
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") {
      contactSidebar.classList.remove("open");
    }
  });
}

// ========== Бургер-меню ==========
const burgerToggle = document.getElementById("burgerToggle");
const burgerDropdown = document.getElementById("burgerDropdown");

if (burgerToggle && burgerDropdown) {
  // Открыть/закрыть по клику на бургер
  burgerToggle.addEventListener("click", function (e) {
    e.stopPropagation();
    this.classList.toggle("open");
    burgerDropdown.classList.toggle("show");
  });

  // Закрыть при клике вне области
  document.addEventListener("click", function (e) {
    if (
      !burgerToggle.contains(e.target) &&
      !burgerDropdown.contains(e.target)
    ) {
      burgerToggle.classList.remove("open");
      burgerDropdown.classList.remove("show");
    }
  });

  // Закрыть при нажатии Escape
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && burgerDropdown.classList.contains("show")) {
      burgerToggle.classList.remove("open");
      burgerDropdown.classList.remove("show");
    }
  });

  // Закрыть при клике по любой ссылке внутри бургер-меню
  burgerDropdown.querySelectorAll("a").forEach((link) => {
    link.addEventListener("click", () => {
      burgerToggle.classList.remove("open");
      burgerDropdown.classList.remove("show");
    });
  });
}
