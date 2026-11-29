import { telegramApiError } from './telegram-errors.js';

export function createAdminMiniappAlerts(db, { token, recipients, url, fetchImpl }) {
  const botId=token.split(':')[0];
  const chats=[...recipients];
  let appUrl;
  try {
    const address=new URL(url);
    if(address.protocol==='https:'&&!address.username&&!address.password){
      address.searchParams.set('tab','orders');
      appUrl=address.href;
    }
  } catch { /* Notifications can also be read directly from the bot menu. */ }
  let timer, request, stopped=false;
  async function flush() {
    if(request||stopped||!chats.length)return;
    const entry=db.prepare(`SELECT a.order_id,a.telegram_id,a.attempts FROM admin_miniapp_alerts a JOIN orders o ON o.id=a.order_id
      WHERE a.bot_id=? AND a.delivered_at IS NULL AND a.next_attempt_at<=? AND o.deleted=0
      AND a.telegram_id IN (${chats.map(()=>'?').join(',')}) ORDER BY a.order_id,a.telegram_id LIMIT 1`).get(botId,Date.now(),...chats);
    if(!entry)return;
    request=new AbortController();
    const timeout=setTimeout(()=>request.abort(),8000);
    try {
      const message={chat_id:entry.telegram_id,text:`Новый заказ #${entry.order_id}`};
      if(appUrl)message.reply_markup={inline_keyboard:[[{text:'Открыть заказы',web_app:{url:appUrl}}]]};
      const response=await fetchImpl(`https://api.telegram.org/bot${token}/sendMessage`,{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(message),signal:request.signal
      });
      const data=await response.json();
      if(!response.ok||!data.ok)throw telegramApiError(data.error_code||response.status,data.parameters?.retry_after);
      if(!stopped)db.prepare('UPDATE admin_miniapp_alerts SET delivered_at=? WHERE bot_id=? AND order_id=? AND telegram_id=?')
        .run(new Date().toISOString(),botId,entry.order_id,entry.telegram_id);
    } catch(error) {
      if(!stopped)db.prepare('UPDATE admin_miniapp_alerts SET attempts=attempts+1,next_attempt_at=? WHERE bot_id=? AND order_id=? AND telegram_id=?')
        .run(Date.now()+Math.max((error.retryAfter||0)*1000,Math.min(300000,5000*2**Math.min(entry.attempts,6))),botId,entry.order_id,entry.telegram_id);
    } finally {
      clearTimeout(timeout);
      request=undefined;
    }
  }
  return {
    enqueue(orderId) {
      for(const chat of chats)db.prepare('INSERT OR IGNORE INTO admin_miniapp_alerts(bot_id,order_id,telegram_id) VALUES (?,?,?)').run(botId,orderId,chat);
    },
    start() {
      if(chats.length){timer=setInterval(()=>void flush(),1000);timer.unref();}
    },
    stop() {stopped=true;clearInterval(timer);request?.abort();},
    flush
  };
}
