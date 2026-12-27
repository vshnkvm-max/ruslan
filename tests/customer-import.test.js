import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createApp} from '../server.js';
import {digest} from '../lib/auth.js';

test('Telegram client import skips duplicates, invalid rows and existing accounts without changing subscriptions',async()=>{
  const directory=mkdtempSync(join(tmpdir(),'shop-customer-import-'));
  const {server,db}=createApp({dbPath:join(directory,'shop.db'),botToken:'',orderBotToken:''});
  const token='c'.repeat(64);
  try{
    db.prepare("INSERT INTO admins VALUES (1,'admin','unused')").run();
    db.prepare('INSERT INTO sessions VALUES (?,1,?,?)').run(digest(token),'csrf',Date.now()+10000);
    db.prepare(`INSERT INTO customers(name,username,email,city,joined,referral_code,telegram_id,banned,deleted,balance)
      VALUES ('Saved name','saved','','','now','SAVED',717171717,1,1,123)`).run();
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const url=`http://127.0.0.1:${server.address().port}/api/customers/import`;
    const request=async (text,auth=true,csrf=true)=>{
      const headers={'Content-Type':'application/json',...(auth?{Cookie:'session='+token}:{}),...(csrf?{'X-CSRF-Token':'csrf'}:{})};
      const response=await fetch(url,{method:'POST',headers,body:JSON.stringify({text})});
      return {status:response.status,data:await response.json()};
    };
    const list='\uFEFF@first_user 1234567890\r\n1234567891 1234567891\r\noldname 717171717\r\nwrong !\r\nfirst_user 1234567890\r\n88 89';
    assert.equal((await request(list,false)).status,401);
    assert.equal((await request(list,true,false)).status,403);
    assert.equal((await request('invalid')).status,400);
    assert.deepEqual(await request(list),{status:200,data:{imported:2,existing:1,duplicates:1,invalid:2,invalidLines:[4,6]}});
    assert.deepEqual((await request(list)).data,{imported:0,existing:3,duplicates:1,invalid:2,invalidLines:[4,6]});
    assert.deepEqual(db.prepare('SELECT username,telegram_id,deleted,banned,balance FROM customers ORDER BY id').all().map(row=>({...row})),[
      {username:'saved',telegram_id:717171717,deleted:1,banned:1,balance:123},
      {username:'first_user',telegram_id:1234567890,deleted:0,banned:0,balance:0},
      {username:'',telegram_id:1234567891,deleted:0,banned:0,balance:0}
    ]);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM broadcast_subscribers').get().n,0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM storefront_bot_messages').get().n,0);
  }finally{
    await new Promise(resolve=>server.close(resolve));
    rmSync(directory,{recursive:true,force:true});
  }
});
