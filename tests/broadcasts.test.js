import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server.js';
import { digest } from '../lib/auth.js';

test('broadcasts require consent, keep delivery state and protect the admin endpoints', async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  const folder=mkdtempSync(join(tmpdir(),'shop-broadcasts-'));
  let updates=[], nextPhotoStatus=429, pollConflict=true;
  const messages=[];
  const {server,db,storefrontBot}=createApp({
    dbPath:join(folder,'shop.db'),botToken:'73:fake-storefront',orderBotToken:'74:fake-admin',
    telegramFetch:async (url,{body})=>{
      const method=url.split('/').at(-1);
      const payload=body instanceof FormData?Object.fromEntries(body):JSON.parse(body);
      if(method==='getUpdates'){
        if(pollConflict)return Response.json({ok:false,error_code:409,description:'secret upstream details'},{status:409});
        return {ok:true,json:async()=>({ok:true,result:updates.filter(update=>update.update_id>=payload.offset)})};
      }
      messages.push({method,payload});
      if(method==='sendPhoto'&&nextPhotoStatus){
        const code=nextPhotoStatus;nextPhotoStatus=0;
        return {ok:false,status:code,json:async()=>({ok:false,error_code:code,parameters:{retry_after:1}})};
      }
      if(payload.chat_id==='19'&&payload.text?.startsWith('Новости'))throw new Error('test network timeout');
      return {ok:true,json:async()=>({ok:true,result:{message_id:1}})};
    }
  });
  try {
    db.prepare("INSERT INTO admins VALUES (1,'admin','unused')").run();
    const cookie='a'.repeat(64);
    db.prepare('INSERT INTO sessions VALUES (?,1,?,?)').run(digest(cookie),'csrf',Date.now()+100000);
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const base=`http://127.0.0.1:${server.address().port}/api/broadcasts`;
    const request=async (body,auth=true,csrf=true,path='')=>{
      const method=body?'POST':'GET';
      const headers={'Content-Type':'application/json',...(auth?{Cookie:'session='+cookie}:{}),...(csrf?{'X-CSRF-Token':'csrf'}:{})};
      const response=await fetch(base+path,{method,headers,body:body?JSON.stringify(body):undefined});
      return {status:response.status,data:await response.json()};
    };
    const command=(update_id,id,text,type='private')=>({update_id,message:{text,from:{id},chat:{id,type}}});
    updates=[command(1,11,'/start'),command(2,12,'/subscribe','group'),command(3,17,'/subscribe'),
      command(4,18,'/subscribe'),command(5,19,'/subscribe')];
    db.prepare(`INSERT INTO customers(id,name,username,email,city,joined,referral_code,telegram_id)
      VALUES (1,'Покупатель','','','','2026-01-01','buyer',17)`).run();
    db.prepare(`INSERT INTO orders(customer_id,status,delivery,address,created_at)
      VALUES (1,'completed','Самовывоз','','2026-01-03')`).run();
    await storefrontBot.tick();
    assert.equal((await request(undefined,false)).status,401);
    const paused=(await request()).data;
    assert.equal(paused.ready,false);
    assert.match(paused.issue,/webhook/);
    assert.doesNotMatch(paused.issue,/secret/);
    pollConflict=false;
    t.mock.timers.tick(10001);
    await storefrontBot.tick();
    assert.equal((await request()).data.issue,'');
    const preview={title:'Проверка',body:'Текст теста',chat_id:17};
    assert.equal((await request(preview,true,true,'/test')).status,403);
    db.prepare("UPDATE settings SET value=? WHERE key='shop'").run(JSON.stringify({managerTelegramId:'555'}));
    assert.equal((await request()).data.canTest,true);
    assert.equal((await request(preview,true,false,'/test')).status,403);
    assert.equal((await request(preview,true,true,'/test')).status,200);
    assert.equal(messages.at(-1).payload.chat_id,'555');
    assert.match(messages.at(-1).payload.text,/Текст теста/);
    assert.equal((await request(preview,true,true,'/test')).status,429);
    assert.deepEqual((await request()).data.campaigns,[]);
    assert.deepEqual((await request()).data.counts,{all:3,purchased:1,new:2});
    const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0a0AAAAASUVORK5CYII=';
    const photo={audience:'purchased',request_key:randomUUID(),title:'<Заголовок>',body:'Фото к новости',image};
    assert.equal((await request(photo,true,false)).status,403);
    assert.equal((await request({...photo,body:'А'.repeat(1024)})).status,400);
    assert.equal((await request(photo)).status,201);
    assert.equal((await request(photo)).status,200);
    await storefrontBot.tick();
    assert.equal((await request()).data.campaigns[0].pending,1);
    t.mock.timers.tick(1001);
    await storefrontBot.tick();
    const photos=messages.filter(message=>message.method==='sendPhoto');
    assert.equal(photos.length,2);
    assert.equal(photos[1].payload.chat_id,'17');
    assert.equal(photos[1].payload.photo.type,'image/png');
    assert.match(photos[1].payload.caption,/^<b>&lt;Заголовок&gt;<\/b>[\s\S]*\/unsubscribe$/);
    assert.equal((await request()).data.campaigns[0].sent,1);

    assert.equal((await request({audience:'new',title:'',body:'Новости',request_key:randomUUID()})).status,201);
    updates.push(command(6,18,'/unsubscribe'));
    t.mock.timers.tick(3100);
    await storefrontBot.tick();
    await storefrontBot.tick();
    const current=(await request()).data;
    assert.deepEqual(current.counts,{all:2,purchased:1,new:1});
    assert.equal(current.campaigns[0].unknown,1);
    assert.equal(current.campaigns[0].skipped,1);
    assert.deepEqual(messages.filter(m=>m.payload.text?.startsWith('Новости')).map(m=>m.payload.chat_id),['19']);
  } finally {
    await new Promise(resolve=>server.close(resolve));
    rmSync(folder,{recursive:true,force:true});
  }
});
