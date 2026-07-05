require("dotenv").config();
const express = require("express");
const fs = require("fs").promises;
const path = require("path");
const cors = require("cors");
const nodemailer = require("nodemailer");

const app = express();
const PORT = 30033;

// SMTP-транспорт для отправки уведомлений на почту (Яндекс)
const mailTransporter = nodemailer.createTransport({
  host: "smtp.yandex.ru",
  port: 465,
  secure: true,
  connectionTimeout: 10000,
  greetingTimeout: 5000,
  socketTimeout: 10000,
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS,
  },
});

// Middleware
app.use(cors()); // Разрешаем запросы с других доменов
app.use(express.json()); // Парсим JSON тело запроса
app.use(express.urlencoded({ extended: true })); // Парсим form-data

// Путь к файлу для сохранения заявок
const DATA_FILE = path.join(__dirname, "feedback.json");

// Путь к файлу для счётчика скачиваний
const DOWNLOADS_FILE = path.join(__dirname, "downloads.json");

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

async function initDownloadsFile() {
  try {
    await fs.access(DOWNLOADS_FILE);
  } catch {
    await fs.writeFile(DOWNLOADS_FILE, JSON.stringify({}, null, 2));
    console.log("Создан файл downloads.json");
  }
}
initDownloadsFile();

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

// Маршрут для трекинга скачиваний
app.post("/api/downloads", async (req, res) => {
  try {
    const { file } = req.body;
    if (!file) {
      return res
        .status(400)
        .json({ success: false, message: "Не указан файл" });
    }

    const raw = await fs.readFile(DOWNLOADS_FILE, "utf8");
    const data = JSON.parse(raw);

    if (!data[file]) {
      data[file] = { count: 0, lastDownloadedAt: null };
    }
    data[file].count += 1;
    data[file].lastDownloadedAt = new Date().toISOString();

    await fs.writeFile(DOWNLOADS_FILE, JSON.stringify(data, null, 2));

    res.json({ success: true, file, count: data[file].count });
  } catch (error) {
    console.error("Ошибка трекинга скачивания:", error);
    res.status(500).json({ success: false, message: "Ошибка сервера" });
  }
});

// Маршрут для просмотра статистики скачиваний
app.get("/api/downloads", async (req, res) => {
  try {
    const raw = await fs.readFile(DOWNLOADS_FILE, "utf8");
    res.json({ success: true, data: JSON.parse(raw) });
  } catch (error) {
    res.status(500).json({ success: false, message: "Ошибка сервера" });
  }
});

// Маршрут для получения всех заявок (только для админки, можно удалить)
// app.get("/api/feedback", async (req, res) => {
//   try {
//     const data = await getFeedbackData();
//     res.json({ success: true, data });
//   } catch (error) {
//     res.status(500).json({
//       success: false,
//       message: "Ошибка при получении данных",
//     });
//   }
// });

// Маршрут для отправки заявки
app.post("/api/feedback", async (req, res) => {
  try {
    const { name, phone, message, consent } = req.body;

    // Валидация
    if (!name || !phone) {
      return res.status(400).json({
        success: false,
        message: "Имя и телефон обязательны для заполнения",
      });
    }

    if (!consent) {
      return res.status(400).json({
        success: false,
        message: "Необходимо согласие на обработку персональных данных",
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
      // Отправляем уведомление на почту
      await sendEmailNotification(newFeedback);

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

// Отправка уведомления на почту
async function sendEmailNotification(feedback) {
  const recipient = process.env.NOTIFY_EMAIL || process.env.EMAIL_USER;

  if (!recipient) {
    console.warn("NOTIFY_EMAIL не задан — уведомление не отправлено");
    return;
  }

  const text = `Новая заявка с сайта

Имя: ${feedback.name}
Телефон: ${feedback.phone}
Вопрос: ${feedback.message || "не указан"}
Время: ${new Date(feedback.date).toLocaleString("ru-RU")}

--`;

  const html = `<div style="max-width:480px;font-family:Arial,sans-serif;color:#222">
<h2 style="color:#1a1a1a">Новая заявка с сайта</h2>
<table style="border-collapse:collapse;width:100%">
  <tr><td style="padding:8px 12px;color:#555;width:80px">Имя:</td><td style="padding:8px 12px"><strong>${feedback.name}</strong></td></tr>
  <tr><td style="padding:8px 12px;color:#555">Телефон:</td><td style="padding:8px 12px"><strong>${feedback.phone}</strong></td></tr>
  <tr><td style="padding:8px 12px;color:#555">Вопрос:</td><td style="padding:8px 12px">${feedback.message || "не указан"}</td></tr>
  <tr><td style="padding:8px 12px;color:#555">Время:</td><td style="padding:8px 12px">${new Date(feedback.date).toLocaleString("ru-RU")}</td></tr>
</table>
<hr style="border:none;border-top:1px solid #e0e0e0;margin:20px 0">
</div>`;

  try {
    await mailTransporter.sendMail({
      from: `"Новая заявка с сайта" <${process.env.EMAIL_USER}>`,
      to: recipient,
      replyTo: process.env.EMAIL_USER,
      subject: `Новая заявка: ${feedback.name} — ${feedback.phone}`,
      text,
      html,
    });
    console.log("Уведомление отправлено на почту:", recipient);
  } catch (error) {
    console.error("Ошибка при отправке почты:", error);
  }
}

// Запуск сервера
app.listen(PORT, () => {
  console.log(`🚀 Сервер запущен на http://localhost:${PORT}`);
  console.log(`📝 API для заявок: http://localhost:${PORT}/api/feedback`);
});
