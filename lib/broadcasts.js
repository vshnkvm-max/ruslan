const hasOrder = `EXISTS (
  SELECT 1 FROM customers c JOIN orders o ON o.customer_id=c.id
  WHERE c.telegram_id=s.chat_id AND c.deleted=0 AND o.deleted=0 AND o.status='completed'
)`;
const eligibility = `NOT EXISTS (
  SELECT 1 FROM customers c WHERE c.telegram_id=s.chat_id AND c.deleted=0 AND (c.banned=1 OR c.status='banned')
)`;
const audiences = { all: '1', purchased: hasOrder, new: 'NOT '+hasOrder };
const recipients = (audience, columns) => `SELECT ${columns} FROM broadcast_subscribers s
  WHERE s.bot_id=? AND ${eligibility} AND ${audiences[audience]}`;
export const unsubscribeLine='\n\nОтписаться: /unsubscribe';
const limits={text:4096-unsubscribeLine.length,photo:1024-unsubscribeLine.length};

export function createBroadcasts(db, { botId, ready, fail, validateImage }) {
  function subscribe(chatId, enabled) {
    if (enabled) {
      db.prepare('INSERT OR IGNORE INTO broadcast_subscribers(bot_id,chat_id) VALUES (?,?)').run(botId,chatId);
      return;
    }
    db.prepare('DELETE FROM broadcast_subscribers WHERE bot_id=? AND chat_id=?').run(botId,chatId);
    db.prepare(`UPDATE broadcast_deliveries SET status='skipped' WHERE chat_id=? AND status='queued'
      AND broadcast_id IN (SELECT id FROM broadcasts WHERE bot_id=?)`).run(chatId,botId);
  }

  function list() {
    const counts=Object.fromEntries(Object.keys(audiences).map(audience=>[
      audience,db.prepare(recipients(audience,'COUNT(*) AS n')).get(botId).n
    ]));
    const campaigns=db.prepare(`SELECT b.id,b.audience,b.title,b.body,b.created_at,length(b.image)>0 AS has_image,
      b.bot_id=? AS current_bot,COUNT(d.chat_id) AS total,
      SUM(d.status='sent') AS sent,SUM(d.status IN ('queued','sending')) AS pending,
      SUM(d.status='failed') AS failed,SUM(d.status='skipped') AS skipped,SUM(d.status='unknown') AS unknown
      FROM (SELECT * FROM broadcasts ORDER BY id DESC LIMIT 50) b JOIN broadcast_deliveries d ON d.broadcast_id=b.id
      GROUP BY b.id ORDER BY b.id DESC`).all(botId);
    return { ready:ready(), counts, campaigns, limits };
  }

  function validateContent(input) {
    const title = typeof input.title==='string'?input.title.trim():'';
    const body = typeof input.body==='string'?input.body.trim():'';
    const image=validateImage(input.image??'');
    const limit=image?limits.photo:limits.text;
    if (!body||title.length>256||body.length+(title?title.length+2:0)>limit) {
      fail(400,`Заполните текст. Заголовок до 256, а всё сообщение до ${limit} символов.`);
    }
    return {title,body,image};
  }

  function create(input) {
    const {audience,request_key:key}=input;
    if (typeof key!=='string'||!/^[-a-f0-9]{36}$/.test(key)) fail(400,'Откройте новую форму рассылки.');
    const existing = db.prepare('SELECT id FROM broadcasts WHERE request_key=? AND bot_id=?').get(key,botId);
    if (existing) return {id:existing.id,repeated:true};
    if (!ready()) fail(409,'Бот витрины должен получать команды подписки. Проверьте BOT_TOKEN и обработку getUpdates.');
    if (typeof audience!=='string'||!Object.hasOwn(audiences,audience)) fail(400,'Выберите аудиторию.');
    const {title,body,image}=validateContent(input);
    db.exec('BEGIN IMMEDIATE');
    try {
      const {id} = db.prepare(`INSERT INTO broadcasts(bot_id,request_key,audience,title,body,image,created_at)
        VALUES (?,?,?,?,?,?,?) ON CONFLICT(request_key) DO NOTHING RETURNING id`)
        .get(botId,key,audience,title,body,image,new Date().toISOString())??{};
      if (!id) {
        const repeated=db.prepare('SELECT id FROM broadcasts WHERE request_key=? AND bot_id=?').get(key,botId);
        if(!repeated)fail(409,'Откройте новую форму рассылки.');
        db.exec('COMMIT');
        return {...repeated,repeated:true};
      }
      const inserted=db.prepare('INSERT INTO broadcast_deliveries(broadcast_id,chat_id) '+recipients(audience,'?,s.chat_id')).run(id,botId);
      if (!inserted.changes) fail(409,'В этой аудитории пока нет подписчиков.');
      db.exec('COMMIT');
      return {id};
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  const setStatus=(job,status)=>db.prepare(`UPDATE broadcast_deliveries SET status=? WHERE broadcast_id=? AND chat_id=? AND status='sending'`)
    .run(status,job.broadcast_id,job.chat_id);

  function take() {
    db.prepare(`UPDATE broadcast_deliveries SET status='unknown' WHERE status='sending' AND claimed_at<=?`).run(Date.now()-60000);
    if (!ready()) return null;
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(`UPDATE broadcast_deliveries AS d SET status='skipped' WHERE status='queued'
        AND broadcast_id IN (SELECT id FROM broadcasts WHERE bot_id=?)
        AND NOT EXISTS (SELECT 1 FROM broadcast_subscribers s WHERE s.bot_id=? AND s.chat_id=d.chat_id AND ${eligibility})`).run(botId,botId);
      const job=db.prepare(`SELECT d.broadcast_id,d.chat_id,b.title,b.body,b.image
        FROM broadcast_deliveries d JOIN broadcasts b ON b.id=d.broadcast_id
        WHERE d.status='queued' AND b.bot_id=? ORDER BY d.broadcast_id,d.chat_id LIMIT 1`).get(botId);
      if (job) db.prepare(`UPDATE broadcast_deliveries SET status='sending',claimed_at=? WHERE broadcast_id=? AND chat_id=?`)
        .run(Date.now(),job.broadcast_id,job.chat_id);
      db.exec('COMMIT');
      return job;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  return {list,create,subscribe,take,setStatus,validateContent};
}
