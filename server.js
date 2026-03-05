const express = require("express");
const fs = require("fs").promises;
const path = require("path");
const cors = require("cors");

const app = express();
const PORT = 30033;

// Middleware
app.use(cors()); // Разрешаем запросы с других доменов
app.use(express.json()); // Парсим JSON тело запроса
app.use(express.urlencoded({ extended: true })); // Парсим form-data

// Путь к файлу для сохранения заявок
const DATA_FILE = path.join(__dirname, "feedback.json");

// Инициализация файла с данными, если его нет
async function initDataFile() {
  try {
    await fs.access(DATA_FILE);
  } catch (error) {
    // Файл не существует, создаем с пустым массивом
    await fs.writeFile(DATA_FILE, JSON.stringify([], null, 2));
    console.log("Создан файл feedback.json");
  }
}

// Вызываем инициализацию при запуске
initDataFile();

// Функция для получения текущих данных
async function getFeedbackData() {
  try {
    const data = await fs.readFile(DATA_FILE, "utf8");
    return JSON.parse(data);
  } catch (error) {
    console.error("Ошибка чтения файла:", error);
    return [];
  }
}

// Функция для сохранения данных
async function saveFeedbackData(data) {
  try {
    await fs.writeFile(DATA_FILE, JSON.stringify(data, null, 2));
    return true;
  } catch (error) {
    console.error("Ошибка записи в файл:", error);
    return false;
  }
}

// Маршрут для получения всех заявок (только для админки, можно удалить)
app.get("/api/feedback", async (req, res) => {
  try {
    const data = await getFeedbackData();
    res.json({ success: true, data });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Ошибка при получении данных",
    });
  }
});

// Маршрут для отправки заявки
app.post("/api/feedback", async (req, res) => {
  try {
    const { name, phone, message } = req.body;

    // Валидация
    if (!name || !phone) {
      return res.status(400).json({
        success: false,
        message: "Имя и телефон обязательны для заполнения",
      });
    }

    // Создаем новую заявку
    const newFeedback = {
      id: Date.now().toString(), // Простой ID на основе времени
      name: name.trim(),
      phone: phone.trim(),
      message: message ? message.trim() : "",
      date: new Date().toISOString(),
      status: "new", // Статус: new, in_progress, completed
    };

    // Получаем текущие данные
    const feedbacks = await getFeedbackData();

    // Добавляем новую заявку
    feedbacks.push(newFeedback);

    // Сохраняем в файл
    const saved = await saveFeedbackData(feedbacks);

    if (saved) {
      // Отправляем уведомление в Telegram (опционально)
      await sendTelegramNotification(newFeedback);

      res.status(201).json({
        success: true,
        message: "Заявка успешно отправлена",
        data: newFeedback,
      });
    } else {
      res.status(500).json({
        success: false,
        message: "Ошибка при сохранении заявки",
      });
    }
  } catch (error) {
    console.error("Ошибка сервера:", error);
    res.status(500).json({
      success: false,
      message: "Внутренняя ошибка сервера",
    });
  }
});

// Опционально: отправка уведомления в Telegram
async function sendTelegramNotification(feedback) {
  // Замените на свои данные
  const TELEGRAM_BOT_TOKEN = "8424485709:AAEzFhRnMBlpNX180C5C9hW4huodSogfCps"; // Получить у @BotFather
  const TELEGRAM_CHAT_ID = 745106558; // Узнать у @userinfobot

  if (!TELEGRAM_BOT_TOKEN || TELEGRAM_BOT_TOKEN === "YOUR_BOT_TOKEN") {
    return; // Пропускаем, если токен не настроен
  }

  const message = `
🔔 Новая заявка с сайта!

👤 Имя: ${feedback.name}
📞 Телефон: ${feedback.phone}
📝 Вопрос: ${feedback.message || "не указан"}
🕐 Время: ${new Date(feedback.date).toLocaleString("ru-RU")}
    `;

  try {
    const url = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`;
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        chat_id: TELEGRAM_CHAT_ID,
        text: message,
        parse_mode: "HTML",
      }),
    });

    if (!response.ok) {
      console.error("Ошибка отправки в Telegram");
    }
  } catch (error) {
    console.error("Ошибка при отправке в Telegram:", error);
  }
}

// Запуск сервера
app.listen(PORT, () => {
  console.log(`🚀 Сервер запущен на http://localhost:${PORT}`);
  console.log(`📝 API для заявок: http://localhost:${PORT}/api/feedback`);
});
