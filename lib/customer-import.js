import { createTelegramCustomer } from './storefront-referrals.js';

export function importTelegramCustomers(db, text, fail) {
  if(typeof text!=='string'||text.length>262144)fail(400,'Вставьте список клиентов или загрузите TXT-файл до 256 КБ.');
  const rows=text.replace(/^\uFEFF/,'').split(/\r?\n/);
  if(rows.length>10000)fail(400,'Разделите список на файлы до 10 000 строк.');
  const customers=new Map();
  const invalidLines=[];
  let invalid=0, duplicates=0;
  for(const [index,line] of rows.entries()){
    const trimmed=line.trim();
    if(!trimmed)continue;
    const fields=trimmed.split(/\s+/);
    const username=fields[0].replace(/^@/,'');
    const telegramId=Number(fields[1]);
    if(fields.length!==2||!/^[1-9]\d{0,15}$/.test(fields[1])||!Number.isSafeInteger(telegramId)||
      !/^[a-zA-Z0-9_]{1,32}$/.test(username)||(/^\d+$/.test(username)&&username!==fields[1])){
      invalid++;
      if(invalidLines.length<20)invalidLines.push(index+1);
      continue;
    }
    if(customers.has(telegramId)){duplicates++;continue;}
    customers.set(telegramId,username===fields[1]?'':username);
  }
  if(!customers.size)fail(400,'В списке нет корректных строк. Укажите username и числовой Telegram ID через пробел.');

  db.exec('BEGIN IMMEDIATE');
  try{
    const known=db.prepare('SELECT 1 FROM customers WHERE telegram_id=?');
    let imported=0, existing=0;
    for(const [id,username] of customers){
      if(known.get(id)){existing++;continue;}
      createTelegramCustomer(db,{id,username});
      imported++;
    }
    db.exec('COMMIT');
    return {imported,existing,duplicates,invalid,invalidLines};
  }catch(error){
    db.exec('ROLLBACK');
    throw error;
  }
}
