const express = require("express");
const fs = require("fs");
const path = require("path");

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 3000;
const DB_FILE = path.join(__dirname, "devices.json");

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || "";
const ADMIN_CHAT_ID = process.env.TELEGRAM_ADMIN_CHAT_ID || "";

function readDb() {
  try {
    if (!fs.existsSync(DB_FILE)) {
      fs.writeFileSync(DB_FILE, JSON.stringify({ devices: {} }, null, 2));
    }
    return JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
  } catch (e) {
    return { devices: {} };
  }
}

function writeDb(db) {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}

function normalizeDeviceId(value) {
  return String(value || "")
    .trim()
    .replace(/[^a-zA-Z0-9_\-:.]/g, "")
    .slice(0, 120);
}

async function sendTelegramMessage(text, buttons) {
  if (!BOT_TOKEN || !ADMIN_CHAT_ID) {
    console.log("Telegram is not configured");
    return;
  }

  const body = {
    chat_id: ADMIN_CHAT_ID,
    text,
    parse_mode: "HTML",
  };

  if (buttons) {
    body.reply_markup = { inline_keyboard: buttons };
  }

  try {
    await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch (e) {
    console.error("Telegram send error:", e.message);
  }
}

app.post("/check", async (req, res) => {
  const deviceId = normalizeDeviceId(req.body.deviceId);
  const model = String(req.body.model || "Unknown model").slice(0, 120);
  const android = String(req.body.android || "Unknown Android").slice(0, 80);
  const appVersion = String(req.body.appVersion || "Unknown version").slice(0, 80);
  const name = String(req.body.name || "Unknown user").slice(0, 120);

  if (!deviceId) {
    return res.status(400).json({
      ok: false,
      status: "error",
      message: "deviceId is required",
    });
  }

  const db = readDb();

  if (!db.devices[deviceId]) {
    db.devices[deviceId] = {
      status: "pending",
      deviceId,
      model,
      android,
      appVersion,
      name,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    writeDb(db);

    const text =
      `🆕 <b>Новий запит доступу</b>\n\n` +
      `👤 Користувач: <b>${name}</b>\n` +
      `📱 Модель: <b>${model}</b>\n` +
      `🤖 Android: <b>${android}</b>\n` +
      `📦 Версія: <b>${appVersion}</b>\n` +
      `🆔 Device ID:\n<code>${deviceId}</code>\n\n` +
      `Статус: <b>Очікує підтвердження</b>`;

    await sendTelegramMessage(text, [
      [
        { text: "✅ Дозволити", callback_data: `approve:${deviceId}` },
        { text: "❌ Заборонити", callback_data: `reject:${deviceId}` },
      ],
    ]);
  }

  const device = db.devices[deviceId];

  return res.json({
    ok: true,
    status: device.status,
    deviceId,
    message:
      device.status === "approved"
        ? "Access approved"
        : device.status === "rejected"
        ? "Access rejected"
        : "Access pending",
  });
});

app.post("/telegram", async (req, res) => {
  const update = req.body;

  if (!update.callback_query) {
    return res.json({ ok: true });
  }

  const callback = update.callback_query;
  const data = callback.data || "";
  const [action, deviceIdRaw] = data.split(":");
  const deviceId = normalizeDeviceId(deviceIdRaw);

  if (!deviceId || !["approve", "reject"].includes(action)) {
    return res.json({ ok: false });
  }

  const db = readDb();

  if (!db.devices[deviceId]) {
    db.devices[deviceId] = {
      status: "pending",
      deviceId,
      createdAt: new Date().toISOString(),
    };
  }

  db.devices[deviceId].status = action === "approve" ? "approved" : "rejected";
  db.devices[deviceId].updatedAt = new Date().toISOString();

  writeDb(db);

  const statusText = action === "approve" ? "✅ ДОЗВОЛЕНО" : "❌ ЗАБОРОНЕНО";

  if (BOT_TOKEN) {
    try {
      await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/answerCallbackQuery`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          callback_query_id: callback.id,
          text: statusText,
        }),
      });

      await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: callback.message.chat.id,
          text: `${statusText}\n\nDevice ID:\n${deviceId}`,
        }),
      });
    } catch (e) {
      console.error("Telegram callback error:", e.message);
    }
  }

  return res.json({ ok: true });
});

app.get("/admin/:action/:deviceId", (req, res) => {
  const action = req.params.action;
  const deviceId = normalizeDeviceId(req.params.deviceId);

  if (!["approve", "reject", "pending"].includes(action)) {
    return res.status(400).send("Bad action");
  }

  const db = readDb();

  if (!db.devices[deviceId]) {
    db.devices[deviceId] = {
      deviceId,
      createdAt: new Date().toISOString(),
    };
  }

  db.devices[deviceId].status =
    action === "approve" ? "approved" : action === "reject" ? "rejected" : "pending";
  db.devices[deviceId].updatedAt = new Date().toISOString();

  writeDb(db);

  res.send(`Device ${deviceId} status: ${db.devices[deviceId].status}`);
});

app.get("/devices", (req, res) => {
  const db = readDb();
  res.json(db);
});

app.get("/", (req, res) => {
  res.send("License server is running");
});

app.listen(PORT, () => {
  console.log(`Server started on port ${PORT}`);
});
