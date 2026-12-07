import { telegramApiError } from './telegram-errors.js';

const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const render = (template, values) => template.replace(
  /\{([a-zA-Z_]+)\}/g, (match, key) => Object.hasOwn(values, key) ? escapeHTML(values[key]) : match
);
const orderEvents = ['placed', 'accepted', 'completed', 'cancelled'];

export function createStorefrontBot(db, { token, settings, shop, canPoll, fetchImpl, log = console.warn }) {
  const botId = token.split(':')[0];
  const offsetKey = 'storefront-bot-offset:' + botId;
  let timer, running, controller, stopped = false, previousPollError = '';
  let nextPoll = 0, nextSend = 0;

  async function call(method, body) {
    controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        signal: controller.signal, body: JSON.stringify(body)
      });
      const result = await response.json();
      if (!response.ok || !result.ok) throw telegramApiError(result.error_code || response.status, result.parameters?.retry_after);
      return result.result;
    } finally { clearTimeout(timeout); controller = undefined; }
  }

  function enqueue(chatId, event, text, replyMarkup) {
    if (!text.trim()) return;
    const message = { chat_id: String(chatId), text, parse_mode: 'HTML', link_preview_options: { is_disabled: true } };
    if (replyMarkup) message.reply_markup = replyMarkup;
    db.prepare('INSERT INTO storefront_bot_messages(bot_id,chat_id,payload) VALUES (?,?,?)')
      .run(botId, String(chatId), JSON.stringify({ event, message }));
  }

  function enqueueOrder(id, event) {
    if (!token || !orderEvents.includes(event)) return;
    const template = settings()[event];
    if (!template?.trim()) return;
    const customer = db.prepare(`SELECT c.telegram_id,c.name,c.balance
      FROM orders o JOIN customers c ON c.id=o.customer_id WHERE o.id=?`).get(id);
    if (!customer?.telegram_id) return;
    const values = { orderId: id, shopName: shop().name || 'Магазин', customerName: customer.name };
    if (event === 'completed') {
      values.bonus = db.prepare(`SELECT COALESCE(SUM(amount),0) AS total FROM balance_operations
        WHERE order_id=? AND kind IN ('cashback','cashback_reversal')`).get(id).total;
      values.bonus_balance = customer.balance;
    }
    enqueue(customer.telegram_id, event, render(template, values));
  }

  async function poll() {
    if (Date.now() < nextPoll || !settings().welcome || !canPoll()) return;
    nextPoll = Date.now() + 3000;
    let offset = Number(db.prepare('SELECT value FROM settings WHERE key=?').get(offsetKey)?.value || 0);
    try {
      const updates = await call('getUpdates', { offset, timeout: 0, limit: 100, allowed_updates: ['message'] });
      if (stopped || !Array.isArray(updates)) return;
      previousPollError = '';
      for (const update of updates) {
        if (!Number.isSafeInteger(update.update_id) || update.update_id < offset) continue;
        offset = update.update_id + 1;
        db.exec('BEGIN IMMEDIATE');
        try {
          const message = update.message;
          const from = message?.from;
          const texts = settings();
          if (texts.welcome && !from?.is_bot && Number.isSafeInteger(from?.id) && from.id > 0 &&
              message.chat?.type === 'private' && message.chat.id === from.id &&
              (message.date ?? 0) >= (texts.welcomeSince || 0) &&
              /^\/start(?:@[a-z0-9_]+)?(?:\s|$)/i.test(message.text || '')) {
            const values = {
              firstName: from.first_name, lastName: from.last_name,
              fullName: [from.first_name, from.last_name].filter(Boolean).join(' '),
              username: from.username, shopName: shop().name || 'Магазин'
            };
            const markup = texts.welcomeButton && texts.welcomeButtonUrl ? { inline_keyboard: [[{
              text: texts.welcomeButtonLabel || 'Открыть магазин',
              web_app: { url: texts.welcomeButtonUrl }
            }]] } : undefined;
            enqueue(from.id, 'welcome', render(texts.welcome, values), markup);
          }
          db.prepare('INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
            .run(offsetKey, String(offset));
          db.exec('COMMIT');
        } catch (error) { db.exec('ROLLBACK'); throw error; }
      }
    } catch (error) {
      if (stopped) return;
      nextPoll = Date.now() + Math.max((error.retryAfter || 0) * 1000, 10000);
      const reason = error.telegramStatus === 409
        ? 'Telegram уже отдаёт команды /start другому процессу или webhook.'
        : 'Не удалось получить команды /start.';
      if (reason !== previousPollError) log('[Бот витрины] ' + reason);
      previousPollError = reason;
    }
  }

  async function flush() {
    if (Date.now() < nextSend) return;
    const jobs = db.prepare(`SELECT * FROM storefront_bot_messages AS job WHERE bot_id=? AND next_attempt_at<=?
      AND NOT EXISTS (SELECT 1 FROM storefront_bot_messages AS earlier
        WHERE earlier.bot_id=job.bot_id AND earlier.chat_id=job.chat_id AND earlier.id<job.id)
      ORDER BY id LIMIT 10`).all(botId, Date.now());
    for (const job of jobs) {
      const { event, message } = JSON.parse(job.payload);
      try {
        if (settings()[event]) await call('sendMessage', message);
        if (!stopped) db.prepare('DELETE FROM storefront_bot_messages WHERE id=?').run(job.id);
      } catch (error) {
        if (stopped) return;
        if ([400, 403].includes(error.telegramStatus)) {
          log(`[Бот витрины] Telegram отклонил сообщение (${error.telegramStatus}).`);
          db.prepare('DELETE FROM storefront_bot_messages WHERE id=?').run(job.id);
          continue;
        }
        const delay = Math.max((error.retryAfter || 0) * 1000, Math.min(300000, 5000 * 2 ** Math.min(job.attempts, 6)));
        db.prepare('UPDATE storefront_bot_messages SET attempts=attempts+1,next_attempt_at=? WHERE id=?')
          .run(Date.now() + delay, job.id);
        // A limit or an upstream failure can affect all chats for this bot.
        nextSend = Date.now() + delay;
        return;
      }
      if (stopped) return;
    }
  }

  function tick() {
    if (!token || stopped || running) return running;
    running = Promise.resolve().then(async () => {
      if (stopped) return;
      await poll();
      if (!stopped) await flush();
    }).catch(() => {
      if (!stopped) log('[Бот витрины] Не удалось обработать очередь сообщений.');
    }).finally(() => { running = undefined; });
    return running;
  }

  return {
    enqueueOrder, tick,
    start() {
      if (!token || timer) return;
      timer = setInterval(tick, 1000);
      timer.unref();
    },
    stop() {
      stopped = true;
      clearInterval(timer);
      controller?.abort();
    }
  };
}
