import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server.js';
import { inventoryReport } from '../public/admin-report.js';
import { insertTestFixtures } from './fixtures/store.js';

test('inventory reports group calendar periods in Moscow and count linked sales once', () => {
  const item={quantity:2,cost:100};
  const data={
    products:[{stock:4,price:200,cost:100},{stock:3,price:300,cost:0}],
    orders:[
      {status:'new'},{status:'accepted'},
      {status:'completed',created_at:'2026-11-29T10:00:00Z',total:1000,delivery_fee:100,balance_spent:50,items:[item]},
      {status:'completed',created_at:'2026-11-23T00:00:00Z',total:300,items:[item]},
      {status:'completed',created_at:'2026-11-29T21:15:00Z',total:200,items:[item]}
    ],
    sales:[{posted:1,total:600,created_at:'2026-11-29T12:00:00Z',items:[item],transaction_id:9}],
    transactions:[
      {id:'t9',type:'income',category:'Продажа',amount:600,created_at:'2026-11-29T12:00:00Z'},
      {id:'t10',type:'income',category:'Продажа',amount:100,created_at:'2026-10-30T10:00:00Z'}
    ]
  };
  const day=inventoryReport(data,'day','2026-11-29');
  assert.deepEqual(day.metrics,{revenue:1650,cost:400,profit:1250,average:825});
  assert.equal(day.buckets[13].revenue,1050);
  assert.equal(day.buckets.length,24);
  assert.deepEqual(day.orders,{new:1,accepted:1,completed:1,cancelled:0});
  assert.deepEqual(day.warehouse,{quantity:7,retail:1700,cost:400,missingCost:1});
  assert.equal(inventoryReport(data,'week','2026-11-29').metrics.revenue,1950);
  assert.equal(inventoryReport(data,'month','2026-11-29').metrics.revenue,2150);
  assert.equal(inventoryReport(data,'year','2026-11-29').metrics.revenue,2250);
  assert.equal(inventoryReport(data,'month','2024-02-29').labels.length,29);
});

const adminBotId='1010000001';
const storefrontBotId='1010000002';
const storefrontToken=storefrontBotId+':test-storefront';
const {publicKey:adminVerificationKey,privateKey:telegramTestSigningKey}=generateKeyPairSync('ed25519');
function adminData(id,{botId=adminBotId,age=0,padded=false}={}) {
  const user=JSON.stringify({id,first_name:'Тест + &=',username:'tester'});
  const authDate=String(Math.floor(Date.now()/1000)-age);
  const query='query/one+two';
  const data=`${botId}:WebAppData\nauth_date=${authDate}\nquery_id=${query}\nuser=${user}`;
  const signature=sign(null,Buffer.from(data),telegramTestSigningKey).toString('base64url')+(padded?'==':'');
  return new URLSearchParams({user,signature,query_id:query,auth_date:authDate,hash:'0'.repeat(64)});
}
function storefrontData(id) {
  const params=new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id})});
  const text=[...params].sort(([a],[b])=>a.localeCompare(b)).map(([key,value])=>key+'='+value).join('\n');
  const secret=createHmac('sha256','WebAppData').update(storefrontToken).digest();
  params.set('hash',createHmac('sha256',secret).update(text).digest('hex'));
  return params.toString();
}

test('reports require signed data from the dedicated bot and grant no admin session', async () => {
  const directory=mkdtempSync(join(tmpdir(),'shop-telegram-report-'));
  const {server,db}=createApp({dbPath:join(directory,'shop.db'),botToken:storefrontToken,
    adminBotId,adminVerificationKey,adminTelegramIds:'42, 83'});
  try {
    insertTestFixtures(db);
    db.prepare('UPDATE products SET flavors=?,flavor_details=? WHERE id=2').run(
      '["Тёплый свет","Холодный свет"]',
      '{"tracked":true,"options":[{"name":"Тёплый свет","stock":5,"markup":0},{"name":"Холодный свет","stock":9,"markup":0}]}'
    );
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const base='http://127.0.0.1:'+server.address().port;
    const valid=adminData(42).toString();
    const access=body=>fetch(base+'/api/admin-miniapp/report',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
    });
    const tampered=adminData(42);
    tampered.set('user',JSON.stringify({id:83}));
    const duplicate=adminData(42);
    duplicate.append('user',JSON.stringify({id:83}));
    for(const init_data of ['',storefrontData(42),adminData(42,{botId:storefrontBotId}).toString(),
      adminData(43).toString(),adminData(42,{age:90000}).toString(),adminData(42,{age:-120}).toString(),
      tampered.toString(),duplicate.toString()]){
      assert.equal((await access({init_data})).status,403);
    }
    assert.equal((await access({init_data:valid,date:'2026-02-30'})).status,400);
    const response=await access({init_data:valid});
    assert.equal(response.status,200);
    assert.equal(response.headers.get('set-cookie'),null);
    const data=await response.json();
    assert.deepEqual(Object.keys(data).sort(),['journal','products','report']);
    assert.deepEqual(data.products.find(product=>product.id===2).flavor_options.map(option=>option.stock),[5,9]);
    assert.ok(data.journal.length>0);
    assert.ok(data.journal.every(entry=>!('customer_name' in entry)&&!('address' in entry)));
    const period=await (await access({init_data:adminData(42,{padded:true}).toString(),period:'year',includeLists:false})).json();
    assert.deepEqual(Object.keys(period),['report']);
    assert.equal(period.report.labels.length,12);
    assert.equal((await fetch(base+'/api/bootstrap')).status,401);
    const screen=await fetch(base+'/admin-miniapp');
    assert.equal(screen.status,200);
    assert.match(screen.headers.get('content-security-policy'),/https:\/\/web\.telegram\.org/);
    assert.match(await screen.text(),/Отчёты магазина/);
  } finally {
    await new Promise(resolve=>server.close(resolve));
    rmSync(directory,{recursive:true,force:true});
  }
});

test('operators manage reserved orders and post variant stock documents once', async () => {
  const directory=mkdtempSync(join(tmpdir(),'shop-telegram-ops-'));
  const messages=[];
  const orderBotId='1010000003';
  const orderBotToken=orderBotId+':test-notifications';
  const {server,db,notifier}=createApp({dbPath:join(directory,'shop.db'),botToken:storefrontToken,orderBotToken,orderChatId:'76',
    adminBotId,adminVerificationKey,adminTelegramIds:'42',adminOperatorIds:'83',
    telegramFetch:async (url,options)=>{
      messages.push({url,body:JSON.parse(options.body)});
      return new Response(JSON.stringify({ok:true,result:{message_id:1}}));
    }});
  try {
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const base='http://127.0.0.1:'+server.address().port;
    async function send(path,body,expected=200) {
      const response=await fetch(base+'/api/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      const data=await response.json();
      assert.equal(response.status,expected,JSON.stringify(data));
      return data;
    }
    const read=adminData(42).toString(),ops=adminData(83).toString();
    const run=(action,payload,expected=200,init_data=ops)=>send('admin-miniapp/action',{action,payload,init_data},expected);
    const stock=id=>db.prepare('SELECT stock FROM products WHERE id=?').get(id).stock;
    await send('admin-miniapp/orders',{init_data:read},403);
    await send('admin-miniapp/orders',{init_data:adminData(83,{botId:orderBotId}).toString()},403);
    await run('supplier',{name:'Недоступно',request_key:'denied'},403,read);
    const supplier={name:'Маяк',contact:'Отдел поставок',request_key:'supplier-1'};
    const {id:supplierId}=await run('supplier',supplier);
    assert.equal((await run('supplier',supplier)).id,supplierId);
    await run('supplier',{...supplier,name:'маяк',request_key:'supplier-2'},409);
    const {id}=await run('product',{name:'Фонарь',category:'Для дома',price:500,cost:100,flavors:['Зелёный'],request_key:'product-1'});
    assert.equal(stock(id),0);
    const purchase={kind:'purchase',supplier:'Маяк',posted:true,paid:800,request_key:'purchase-1',
      items:[{product_id:id,cost:100,flavors:[{name:'Зелёный',quantity:6,markup:0},{name:'Синий',quantity:2,markup:50}]}]};
    await run('document',purchase);
    await run('document',purchase);
    assert.equal(stock(id),8);

    const sale={kind:'sale',customer:'Покупатель',posted:false,paid:500,request_key:'sale-1',
      items:[{product_id:id,price:500,flavors:[{name:'Зелёный',quantity:1}]}]};
    const {id:saleId}=await run('document',sale);
    assert.equal(stock(id),8);
    const getDoc=(kind,id)=>send('admin-miniapp/document',{init_data:ops,kind,id});
    assert.equal((await getDoc('sale',saleId)).posted,false);
    await run('post-draft',{kind:'sale',id:saleId});
    await run('post-draft',{kind:'sale',id:saleId});
    assert.equal(stock(id),7);
    const writeoff={kind:'writeoff',reason:'Повреждение',posted:true,request_key:'writeoff-1',
      items:[{product_id:id,flavors:[{name:'Синий',quantity:1}]}]};
    const {id:writeoffId}=await run('document',writeoff);
    await run('document',writeoff);
    assert.equal(stock(id),6);
    assert.equal((await getDoc('writeoff',writeoffId)).total,100);
    await run('document',{...writeoff,request_key:'writeoff-failed',
      items:[{product_id:id,flavors:[{name:'Зелёный',quantity:1},{name:'Синий',quantity:2}]}]},409);
    assert.equal(stock(id),6);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM transactions').get().count,2);

    const checkout={init_data:storefrontData(21),request_key:'telegram-admin-test-order',delivery_method:'metro',
      delivery_location:'Гагаринская',items:[{product_id:id,flavor:'Синий',quantity:1,price:550}]};
    const {order}=await send('storefront/orders',checkout,201);
    assert.equal(stock(id),5);
    const list=await send('admin-miniapp/orders',{init_data:ops});
    assert.deepEqual(list.orders[0].items,[{name:'Фонарь — Синий',price:550,quantity:1}]);
    assert.equal(list.orders[0].telegram_id,21);
    assert.equal(list.orders[0].total,650);
    assert.equal(list.orders[0].address,'Гагаринская');
    await notifier.flush();
    await notifier.flush();
    assert.equal(messages.length,1);
    assert.equal(messages[0].url,`https://api.telegram.org/bot${orderBotToken}/sendMessage`);
    assert.equal(messages[0].body.chat_id,'76');
    await run('order',{id:order.id,from:'new',status:'accepted'});
    await run('order',{id:order.id,from:'new',status:'cancelled'},409);
    await run('order',{id:order.id,from:'accepted',status:'cancelled'});
    await run('order',{id:order.id,from:'accepted',status:'cancelled'});
    assert.equal(stock(id),6);

    const report=await send('admin-miniapp/report',{init_data:ops});
    assert.equal(report.operator,true);
    assert.equal(report.suppliers[0].name,'Маяк');
    assert.ok(report.journal.some(row=>row.type==='writeoff'&&row.document_id===writeoffId));
    assert.equal((await send('admin-miniapp/report',{init_data:read})).operator,undefined);
  } finally {
    await new Promise(resolve=>server.close(resolve));
    rmSync(directory,{recursive:true,force:true});
  }
});
