"use strict";

// Автономная самопроверка без токена и без сети.
// Запуск: node selftest.cjs (или multitool-node selftest.cjs)

const fs = require("fs");
const os = require("os");
const path = require("path");
const assert = require("assert");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "delo54-max-selftest-"));
process.env.DATA_DIR = tmpDir;
process.env.MAX_TOKEN = ""; // сеть не используется: api подменён ниже
process.env.KODIK_API_KEY = "";

const bot = require("./max-bot.cjs");

let midCounter = 0;
let sent = [];

function resetSent() {
  sent = [];
}

function mockApi(method, endpoint, query, body) {
  if (endpoint === "/messages" && method === "POST") {
    const mid = "mid-" + ++midCounter;
    const record = { method, endpoint, query: Object.assign({}, query), body: JSON.parse(JSON.stringify(body || {})), mid };
    sent.push(record);
    return Promise.resolve({
      message: {
        body: { mid, seq: midCounter, text: body.text || null, attachments: body.attachments || null },
        recipient: { chat_type: "dialog", user_id: Number(query.user_id) },
      },
    });
  }
  if (endpoint === "/answers") return Promise.resolve({ success: true });
  if (endpoint === "/updates") return Promise.resolve({ updates: [], marker: 1 });
  if (endpoint === "/uploads") return Promise.resolve({ url: "https://upload.test/upload" });
  return Promise.resolve({});
}

function userMessage(userId, text, mid, extra) {
  return Object.assign(
    {
      sender: { user_id: userId, first_name: "Пользователь", is_bot: false },
      recipient: { chat_type: "dialog", user_id: userId, chat_id: userId },
      timestamp: Date.now(),
      body: { mid, seq: ++midCounter, text },
    },
    extra || {}
  );
}

function callbackUpdate(userId, payload, messageMid) {
  return {
    update_type: "message_callback",
    timestamp: Date.now(),
    callback: {
      callback_id: "cb-" + payload,
      payload,
      user: { user_id: userId, first_name: "Пользователь", is_bot: false },
    },
    message: {
      sender: { user_id: 1, first_name: "Бот", is_bot: true },
      recipient: { chat_type: "dialog", user_id: userId, chat_id: userId },
      timestamp: Date.now(),
      body: { mid: messageMid, seq: 1, text: "Кнопки" },
    },
  };
}

function lastTo(userId) {
  const list = sent.filter((s) => String(s.query.user_id) === String(userId));
  return list[list.length - 1];
}

function allTo(userId) {
  return sent.filter((s) => String(s.query.user_id) === String(userId));
}

let passed = 0;
function ok(name) {
  passed += 1;
  console.log("✓ " + name);
}

async function main() {
  // --- Чистые функции ---
  assert.strictEqual(bot.isTextDocument("чек.pdf"), true);
  assert.strictEqual(bot.isTextDocument("чек.PDF"), true);
  assert.strictEqual(bot.isTextDocument("акт.docx"), true);
  assert.strictEqual(bot.isTextDocument("фото.jpg"), false);
  assert.strictEqual(bot.isTextDocument(""), false);
  ok("isTextDocument: pdf/docx пропускает, jpg нет");

  const masked = bot.maskPii("Иван, +7 999 000-00-00, @ivan_petrov, ivan@mail.ru, ИНН 7707083893");
  assert.ok(masked.includes("[телефон]"), masked);
  assert.ok(masked.includes("[username]"), masked);
  assert.ok(masked.includes("[email]"), masked);
  assert.ok(masked.includes("[ИНН]"), masked);
  assert.ok(!/79990000000|999|000-00-00/.test(masked), masked);
  assert.ok(!masked.includes("ivan_petrov"), masked);
  assert.ok(!masked.includes("7707083893"), masked);
  ok("maskPii: телефон, @username, e-mail и ИНН маскируются");

  const rulePrice = bot.autoReply("Сколько стоит?", { service: "Документы и КП", price: "от 3 000 ₽" });
  assert.ok(rulePrice.text.includes("Стоимость по вашей заявке: «Документы и КП» — от 3 000 ₽"), rulePrice.text);
  assert.strictEqual(rulePrice.notifyAdmin, false);
  const ruleInvoice = bot.autoReply("Выставите счет", null);
  assert.strictEqual(ruleInvoice.notifyAdmin, true);
  assert.ok(ruleInvoice.text.includes("Счёт на оплату выставит специалист"));
  ok("autoReply: цена и запрос счёта (эскалация)");

  // --- Сценарий: админ и клиент ---
  bot.__setApiForTests(mockApi);
  bot.__resetStateForTests();
  resetSent();

  await bot.handleUpdate({
    update_type: "bot_started",
    timestamp: Date.now(),
    chat_id: 999,
    user: { user_id: 999, first_name: "Владелец", is_bot: false },
  });
  assert.strictEqual(bot.__getStateForTests().adminUserId, "999");
  assert.ok(lastTo(999).body.text.includes("Режим администратора"), lastTo(999).body.text);
  ok("bot_started владельца: назначается админ, показывается админ-подсказка");

  await bot.handleUpdate({
    update_type: "bot_started",
    timestamp: Date.now(),
    chat_id: 111,
    user: { user_id: 111, first_name: "Иван", is_bot: false },
  });
  assert.strictEqual(bot.__getStateForTests().adminUserId, "999");
  assert.strictEqual(bot.__getStateForTests().chats["111"].step, "choose");
  const welcome = lastTo(111);
  assert.ok(welcome.body.text.includes("Здравствуйте! Это «Дело 54»"), welcome.body.text);
  assert.strictEqual(welcome.body.attachments[0].type, "inline_keyboard");
  assert.strictEqual(welcome.body.attachments[0].payload.buttons.length, 6);
  ok("bot_started клиента: приветствие и меню из 6 услуг");

  await bot.handleUpdate(callbackUpdate(111, "svc:docs", "cb-svc-1"));
  assert.strictEqual(bot.__getStateForTests().chats["111"].step, "describe");
  assert.ok(lastTo(111).body.text.includes("Выбрано: Документы и КП."));
  assert.ok(lastTo(111).body.link && lastTo(111).body.link.mid === "cb-svc-1");
  ok("кнопка услуги: выбран «Документы и КП», шаг «описание»");

  await bot.handleUpdate({
    update_type: "message_created",
    timestamp: Date.now(),
    message: userMessage(111, "Нужно коммерческое предложение на краны", "m-desc"),
  });
  assert.strictEqual(bot.__getStateForTests().chats["111"].step, "contact");
  assert.ok(lastTo(111).body.text.includes("Как к вам обращаться"));
  ok("описание задачи: шаг «контакт»");

  await bot.handleUpdate({
    update_type: "message_created",
    timestamp: Date.now(),
    message: userMessage(111, "Иван, +7 999 000-00-00, @ivan", "m-contact"),
  });
  assert.strictEqual(bot.__getStateForTests().chats["111"].step, "payer");
  assert.strictEqual(lastTo(111).body.attachments[0].type, "inline_keyboard");
  assert.strictEqual(lastTo(111).body.attachments[0].payload.buttons.length, 2);
  ok("контакт: шаг выбора плательщика, кнопки физлицо/юрлицо");

  await bot.handleUpdate(callbackUpdate(111, "payer:company", "cb-payer-1"));
  assert.strictEqual(bot.__getStateForTests().chats["111"].step, "company_name");
  assert.ok(lastTo(111).body.text.includes("Укажите название организации или ИП"));
  ok("юрлицо: запрос названия");

  await bot.handleUpdate({
    update_type: "message_created",
    timestamp: Date.now(),
    message: userMessage(111, "ООО Ромашка", "m-company"),
  });
  assert.strictEqual(bot.__getStateForTests().chats["111"].step, "company_inn");
  assert.ok(lastTo(111).body.text.includes("Теперь укажите ИНН"));
  ok("название: запрос ИНН");

  await bot.handleUpdate({
    update_type: "message_created",
    timestamp: Date.now(),
    message: userMessage(111, "123", "m-inn-bad"),
  });
  assert.strictEqual(bot.__getStateForTests().chats["111"].step, "company_inn");
  assert.ok(lastTo(111).body.text.includes("ИНН должен состоять из 10 цифр"));
  ok("неверный ИНН: просим повторить");

  await bot.handleUpdate({
    update_type: "message_created",
    timestamp: Date.now(),
    message: userMessage(111, "7707083893", "m-inn"),
  });
  assert.strictEqual(bot.__getStateForTests().chats["111"].step, "confirm");
  assert.ok(lastTo(111).body.text.includes("Плательщик: Юрлицо / ИП — ООО Ромашка, ИНН 7707083893"), lastTo(111).body.text);
  ok("верный ИНН: сводка заявки и подтверждение");

  resetSent();
  await bot.handleUpdate(callbackUpdate(111, "confirm", "cb-confirm"));
  const ordersLines = fs.readFileSync(path.join(tmpDir, "заявки.jsonl"), "utf8").trim().split("\n");
  assert.strictEqual(ordersLines.length, 1);
  const order = JSON.parse(ordersLines[0]);
  assert.strictEqual(order.service, "Документы и КП");
  assert.strictEqual(order.contact, "Иван, +7 999 000-00-00, @ivan");
  assert.strictEqual(order.payer, "Юрлицо / ИП");
  assert.strictEqual(order.payerName, "ООО Ромашка");
  assert.strictEqual(order.payerInn, "7707083893");
  assert.strictEqual(order.payerDetails, "ООО Ромашка, ИНН 7707083893");
  assert.ok(allTo(111).some((s) => s.body.text.includes("Заявка " + order.id + " принята")));
  const notif = allTo(999).find((s) => s.body.text.includes("Новая заявка " + order.id));
  assert.ok(notif, "уведомление админу не отправлено");
  assert.ok(notif.body.text.includes("Плательщик: Юрлицо / ИП — ООО Ромашка, ИНН 7707083893"));
  assert.strictEqual(bot.__getStateForTests().msgMap[notif.mid], "111");
  assert.strictEqual(bot.__getStateForTests().msgMapReply[notif.mid], "cb-confirm");
  ok("подтверждение: заявка записана, плательщик и ИНН сохранены, админу уведомление");

  // --- Ответ владельца реплаем ---
  resetSent();
  await bot.handleUpdate({
    update_type: "message_created",
    timestamp: Date.now(),
    message: userMessage(999, "Счёт готов, проверьте.", "m-admin-1", {
      link: { type: "reply", message: { mid: notif.mid } },
    }),
  });
  const adminReplyToClient = allTo(111).find((s) => s.body.text === "💬 Сообщение от специалиста:\n\nСчёт готов, проверьте.");
  assert.ok(adminReplyToClient, "ответ владельца не дошёл до клиента");
  assert.strictEqual(adminReplyToClient.body.link.mid, "cb-confirm");
  assert.ok(allTo(999).some((s) => s.body.text === "✓ Отправлено клиенту."));
  ok("реплай владельца: текст с цитатой уходит клиенту");

  // --- Пересылка документа (по токену вложения) ---
  resetSent();
  await bot.handleUpdate({
    update_type: "message_created",
    timestamp: Date.now(),
    message: userMessage(999, "Чек за декабрь", "m-admin-doc", {
      link: { type: "reply", message: { mid: notif.mid } },
      body: {
        mid: "m-admin-doc",
        seq: 20,
        text: "Чек за декабрь",
        attachments: [
          {
            type: "file",
            filename: "чек-декабрь.pdf",
            size: 1234,
            payload: { url: "https://files.test/чек-декабрь.pdf", token: "tok-file-1" },
          },
        ],
      },
    }),
  });
  const fileMsg = allTo(111).find((s) => s.body.attachments && s.body.attachments[0] && s.body.attachments[0].type === "file");
  assert.ok(fileMsg, "файл не отправлен клиенту");
  assert.strictEqual(fileMsg.body.attachments[0].payload.token, "tok-file-1");
  assert.strictEqual(fileMsg.body.text, "Чек за декабрь");
  assert.strictEqual(fileMsg.body.link.mid, "cb-confirm");
  assert.ok(allTo(999).some((s) => s.body.text === "✓ Документ отправлен клиенту."));
  ok("документ владельца: PDF переслан клиенту с подписью и цитатой");

  resetSent();
  await bot.handleUpdate({
    update_type: "message_created",
    timestamp: Date.now(),
    message: userMessage(999, "", "m-admin-photo", {
      link: { type: "reply", message: { mid: notif.mid } },
      body: { mid: "m-admin-photo", seq: 21, text: null, attachments: [{ type: "image", payload: { url: "https://files.test/x.jpg" } }] },
    }),
  });
  assert.strictEqual(allTo(111).length, 0);
  assert.ok(lastTo(999).body.text.includes("Можно отправить только текстовый документ"));
  ok("фото от владельца: отклонено с подсказкой");

  // --- Вопрос клиента после заявки: откат на правила без ИИ-ключа ---
  resetSent();
  await bot.handleUpdate({
    update_type: "message_created",
    timestamp: Date.now(),
    message: userMessage(111, "Сколько стоит?", "m-after-order"),
  });
  assert.ok(lastTo(111).body.text.includes("Стоимость по вашей заявке: «Документы и КП» — от 3 000 ₽"), lastTo(111).body.text);
  const logLines = fs.readFileSync(path.join(tmpDir, "переписка.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.ok(logLines.some((e) => e.chatId === "111" && e.from === "client" && e.text === "Сколько стоит?"));
  assert.ok(logLines.some((e) => e.chatId === "111" && e.from === "ai" && e.text.includes("3 000 ₽")));
  ok("вопрос после заявки: ответ по правилам и запись в переписку");

  // --- Свободный текст на шаге выбора услуги ---
  resetSent();
  await bot.handleUpdate({
    update_type: "bot_started",
    timestamp: Date.now(),
    chat_id: 222,
    user: { user_id: 222, first_name: "Мария", is_bot: false },
  });
  await bot.handleUpdate({
    update_type: "message_created",
    timestamp: Date.now(),
    message: userMessage(222, "Нужен сайт для кафе", "m-222-1"),
  });
  assert.strictEqual(bot.__getStateForTests().chats["222"].service, "other");
  assert.strictEqual(bot.__getStateForTests().chats["222"].step, "contact");
  assert.ok(lastTo(222).body.text.includes("Принял задачу"));
  ok("свободный текст на первом шаге: создаётся задача «Другое»");

  // --- Команды админа ---
  resetSent();
  await bot.handleUpdate({
    update_type: "message_created",
    timestamp: Date.now(),
    message: userMessage(999, "/stats", "m-admin-stats"),
  });
  assert.ok(lastTo(999).body.text.includes("Заявок всего: 1"), lastTo(999).body.text);
  ok("/stats: считает заявки");

  console.log("\nВсе проверки пройдены: " + passed);
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

main().catch((e) => {
  console.error("ПРОВАЛ:", e && e.stack ? e.stack : e);
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch (_) {}
  process.exit(1);
});
