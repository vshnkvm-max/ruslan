import { createOrderBotManagers } from './order-bot-managers.js';
import { telegramApiError, telegramFailure } from './telegram-errors.js';

// Durable, at-least-once delivery. Each recipient and confirmed message has its own checkpoint.
export function createOrderNotifier(db, { token = '', chatId = '', usernames = '', getManagerChatId = () => '',
  onManagerChat = () => {}, fetchImpl = fetch, log = process.env.NODE_ENV === 'production' ? message => console.warn(message) : () => {} } = {}) {
  const explicitChat = /^\d+$/.test(String(chatId)) ? String(chatId) : '';
  const directChat = () => getManagerChatId() || explicitChat;
  let timer, running, stopped = false;
  const controllers = new Set();
  const errors = { poll: '', registration: '', delivery: '' };
  function report(kind, message) {
    if (errors[kind] === message) return;
    errors[kind] = message;
    if (message) log('[Бот заказов] ' + message);
  }
  async function call(method, body) {
    const controller = new AbortController(); controllers.add(controller);
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal, body: JSON.stringify(body)
      });
      const result = await response.json();
      if (!response.ok || !result.ok) throw telegramApiError(result.error_code || response.status, result.parameters?.retry_after);
      return result.result;
    } finally { clearTimeout(timeout); controllers.delete(controller); }
  }
  const managers = createOrderBotManagers(db, {
    token, usernames, call, isStopped: () => stopped || Boolean(directChat()),
    onPollError: error => report('poll', telegramFailure(error, 'getUpdates')),
    onPollSuccess: () => report('poll', ''),
    onRegistrationError: error => report('registration', typeof error === 'string' ? error : telegramFailure(error, 'sendMessage'))
  });
  const recipients = () => {
    const direct = directChat();
    return direct ? [direct] : managers.recipients();
  };
  function rememberManager(result, chat) {
    if (chat === getManagerChatId() && result?.chat?.type === 'private' && String(result.chat.id) === chat) {
      try { onManagerChat(chat, result.chat.username); }
      catch { /* A contact lookup must not resend a confirmed Telegram message. */ }
    }
  }
  async function flush() {
    if (stopped || !token || running) return running;
    const direct = directChat();
    const chats = direct ? [direct] : managers.recipients();
    if (!chats.length) return;
    running = (async () => {
      // Only orders without recipient checkpoints can use the legacy single-chat progress.
      if (direct && direct === explicitChat) db.prepare(`INSERT OR IGNORE INTO order_notification_deliveries(order_id,chat_id,sent_count,attempts,next_attempt_at,last_error)
        SELECT n.order_id,?,n.sent_count,n.attempts,n.next_attempt_at,n.last_error FROM order_notifications n
        WHERE n.delivered_at IS NULL AND NOT EXISTS (SELECT 1 FROM order_notification_deliveries d WHERE d.order_id=n.order_id)`).run(direct);
      for (const chat of chats) db.prepare(`INSERT OR IGNORE INTO order_notification_deliveries(order_id,chat_id)
        SELECT order_id,? FROM order_notifications WHERE delivered_at IS NULL`).run(chat);
      const placeholders = chats.map(() => '?').join(',');
      const entries = db.prepare(`SELECT d.*,n.messages FROM order_notification_deliveries d JOIN order_notifications n ON n.order_id=d.order_id
        WHERE n.delivered_at IS NULL AND d.delivered_at IS NULL AND d.next_attempt_at<=? AND d.chat_id IN (${placeholders})
        ORDER BY (d.attempts>0),d.order_id,d.chat_id LIMIT 5`).all(Date.now(), ...chats);
      for (const entry of entries) {
        if (stopped) break;
        try {
          const messages = JSON.parse(entry.messages);
          const order = db.prepare('SELECT status,deleted FROM orders WHERE id=?').get(entry.order_id);
          const state = order?.deleted ? 'Удалён' : ({new:'Новый',accepted:'Принят',completed:'Выполнен',cancelled:'Отменён'}[order?.status] || 'Неизвестен');
          for (let i = entry.sent_count; i < messages.length; i++) {
            if (stopped || directChat() !== direct) return;
            const sent = await call('sendMessage', { chat_id: entry.chat_id, text: messages[i] + '\n\nСтатус на момент отправки: ' + state, link_preview_options: { is_disabled: true } });
            if (stopped) return;
            db.prepare("UPDATE order_notification_deliveries SET sent_count=?,last_error='' WHERE order_id=? AND chat_id=?").run(i + 1, entry.order_id, entry.chat_id);
            rememberManager(sent, entry.chat_id);
          }
          if (!stopped) db.prepare("UPDATE order_notification_deliveries SET delivered_at=?,last_error='' WHERE order_id=? AND chat_id=?").run(new Date().toISOString(), entry.order_id, entry.chat_id);
        } catch (error) {
          if (!stopped) {
            const message = telegramFailure(error, 'sendMessage');
            report('delivery', message);
            db.prepare('UPDATE order_notification_deliveries SET attempts=attempts+1,next_attempt_at=?,last_error=? WHERE order_id=? AND chat_id=?').run(Date.now() + Math.max((error.retryAfter || 0) * 1000, Math.min(300000, 5000 * 2 ** Math.min(entry.attempts, 6))), message, entry.order_id, entry.chat_id);
          }
        }
      }
      if (!stopped && directChat() === direct) {
        const pending = db.prepare('SELECT order_id FROM order_notifications WHERE delivered_at IS NULL').all();
        for (const {order_id} of pending) {
          const aggregate = db.prepare(`SELECT MIN(sent_count) AS sent_count,MAX(attempts) AS attempts,MIN(next_attempt_at) AS next_attempt_at,COUNT(*) AS total,COUNT(delivered_at) AS delivered FROM order_notification_deliveries WHERE order_id=? AND chat_id IN (${placeholders})`).get(order_id, ...chats);
          if (!aggregate.total) continue;
          const done = aggregate.total === chats.length && aggregate.delivered === aggregate.total;
          const failure = done ? '' : db.prepare(`SELECT last_error FROM order_notification_deliveries WHERE order_id=? AND delivered_at IS NULL AND last_error!='' AND chat_id IN (${placeholders}) LIMIT 1`).get(order_id,...chats)?.last_error || '';
          db.prepare('UPDATE order_notifications SET sent_count=?,attempts=?,next_attempt_at=?,delivered_at=?,last_error=? WHERE order_id=?').run(aggregate.sent_count,aggregate.attempts,aggregate.next_attempt_at,done?new Date().toISOString():null,done?'':failure,order_id);
        }
        if (!db.prepare('SELECT 1 FROM order_notifications WHERE delivered_at IS NULL LIMIT 1').get()) report('delivery', '');
      }
    })().finally(() => { running = undefined; });
    return running;
  }
  let lastTestAt=0;
  async function testDelivery() {
    const chat=directChat();
    if(!token || !chat) return {ok:false,error:!token
      ? 'Укажите токен админ-бота в ORDER_BOT_TOKEN.'
      : 'Сначала сохраните Telegram ID менеджера.'};
    const now=Date.now();
    if(now-lastTestAt<10000)return {ok:false,error:'Подождите 10 секунд перед повторной проверкой.'};
    lastTestAt=now;
    let botUsername='';
    try {
      const bot=await call('getMe',{});
      if(/^[A-Za-z0-9_]{1,32}$/.test(bot?.username||''))botUsername=bot.username;
    } catch(error) {
      return {ok:false,error:telegramFailure(error,'getMe')};
    }
    try {
      const sent=await call('sendMessage',{chat_id:chat,text:'Проверка уведомлений. Новые заказы будут приходить в этот чат.'});
      if(!stopped)rememberManager(sent,chat);
      void Promise.resolve(running).then(()=>{
        if(stopped||directChat()!==chat)return;
        db.prepare(`UPDATE order_notification_deliveries SET next_attempt_at=0
          WHERE chat_id=? AND delivered_at IS NULL AND last_error NOT IN ('',?)`)
          .run(chat,telegramFailure({telegramStatus:429},'sendMessage'));
        return flush();
      }).catch(()=>report('delivery','Не удалось обработать очередь уведомлений.'));
      return {ok:true,botUsername};
    } catch(error) {
      return {ok:false,botUsername,error:telegramFailure(error,'sendMessage')};
    }
  }

  return {
    testDelivery,
    get configured() { return Boolean(token && recipients().length); },
    get recipientCount() { return recipients().length; },
    get registrationEnabled() { return !directChat() && managers.enabled; },
    get error() {
      if (!token) return 'Не задан ORDER_BOT_TOKEN. Укажите токен админ-бота в /etc/gas-shop.env и перезапустите службу.';
      const direct = directChat();
      if (direct) return db.prepare(`SELECT d.last_error FROM order_notification_deliveries d
        JOIN order_notifications n ON n.order_id=d.order_id WHERE d.chat_id=? AND n.delivered_at IS NULL AND d.delivered_at IS NULL AND d.last_error!='' LIMIT 1`).get(direct)?.last_error || '';
      if (!managers.enabled) return 'Укажите Telegram ID менеджера в разделе «Редактирование». Менеджеру нужно открыть чат с админ-ботом и нажать «Старт».';
      return errors.poll || errors.registration || errors.delivery;
    },
    flush, pollManagers: () => managers.poll(true),
    start() {
      if (timer || stopped) return;
      if (!token) { log('[Бот заказов] ' + this.error); return; }
      const tick = () => { void managers.poll(); void flush(); };
      timer = setInterval(tick, 1000); timer.unref(); tick();
    },
    stop() { stopped = true; clearInterval(timer); for (const controller of controllers) controller.abort(); }
  };
}
