import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server.js';
import { digest, hashPassword } from '../lib/auth.js';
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

test('completed orders use the Moscow completion day and legacy orders use the scheduled pickup', () => {
  const created_at='2026-12-31T12:00:00.000Z';
  const order={status:'completed',created_at,meeting_date:'2027-01-01',total:1500,items:[{quantity:1,cost:500}]};
  const data={products:[],transactions:[],sales:[],orders:[
    {...order,completed_at:'2027-01-01T21:15:00.000Z'},
    {...order,completed_at:created_at},
    {...order,status:'accepted'}
  ]};
  assert.equal(inventoryReport(data,'day','2026-12-31').metrics.revenue,0);
  assert.equal(inventoryReport(data,'day','2027-01-01').metrics.revenue,1500);
  const actual=inventoryReport(data,'day','2027-01-02');
  assert.deepEqual(actual.metrics,{revenue:1500,cost:500,profit:1000,average:1500});
  assert.equal(actual.buckets[0].revenue,1500);
  const legacy={...data,orders:[{...order,meeting_date:'2027-02-31'}]};
  assert.equal(inventoryReport(legacy,'day','2026-12-31').metrics.revenue,1500);
});

const storefrontToken='1010000002:test-storefront';
const password='miniapp-test-password';
function insertAdmin(db) {
  db.prepare('INSERT INTO admins(username,password) VALUES (?,?)').run('admin',hashPassword(password));
}
function post(base,path,payload,headers={}) {
  return fetch(base+'/api/'+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(payload)});
}
async function loginMiniapp(base) {
  const response=await post(base,'admin-miniapp/login',{username:'admin',password});
  assert.equal(response.status,200);
  assert.equal(response.headers.get('set-cookie'),null);
  assert.equal(response.headers.get('cache-control'),'no-store');
  const {session,username,csrf}=await response.json();
  assert.match(session,/^[a-f0-9]{64}$/);
  assert.equal(username,'admin');
  assert.match(csrf,/^[a-f0-9]{64}$/);
  return session;
}
function storefrontData(id,botToken=storefrontToken,authDate=Math.floor(Date.now()/1000)) {
  const params=new URLSearchParams({auth_date:String(authDate),user:JSON.stringify(botToken===storefrontToken?{id}:{id,username:'testmanager'})});
  const text=[...params].sort(([a],[b])=>a.localeCompare(b)).map(([key,value])=>key+'='+value).join('\n');
  const secret=createHmac('sha256','WebAppData').update(botToken).digest();
  params.set('hash',createHmac('sha256',secret).update(text).digest('hex'));
  return params.toString();
}

test('Mini App requires a revocable administrator session without using web cookies', async () => {
  const directory=mkdtempSync(join(tmpdir(),'shop-telegram-report-'));
  const {server,db}=createApp({dbPath:join(directory,'shop.db')});
  try {
    insertAdmin(db);
    insertTestFixtures(db);
    db.prepare('UPDATE products SET flavors=?,flavor_details=? WHERE id=2').run(
      '["Тёплый свет","Холодный свет"]',
      '{"tracked":true,"options":[{"name":"Тёплый свет","stock":5,"markup":0},{"name":"Холодный свет","stock":9,"markup":0}]}'
    );
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const base='http://127.0.0.1:'+server.address().port;
    assert.equal((await post(base,'admin-miniapp/login',{username:'admin',password:'wrong'})).status,401);
    for(const [route,payload] of Object.entries({report:{},orders:{},document:{kind:'sale',id:1},action:{action:'supplier',payload:{name:'Недоступно',request_key:'denied'}}})){
      assert.equal((await post(base,'admin-miniapp/'+route,{...payload,init_data:storefrontData(42)})).status,401);
    }
    const beforeLogin=Date.now();
    const session=await loginMiniapp(base);
    const rememberedFor=30*24*60*60*1000;
    const {expires}=db.prepare('SELECT expires FROM sessions WHERE token=?').get(digest('admin-miniapp-v2:'+session));
    assert.ok(expires>=beforeLogin+rememberedFor&&expires<=Date.now()+rememberedFor);
    const headers={Authorization:'Bearer '+session};
    const webLogin=await post(base,'auth/login',{username:'admin',password});
    const webCookie=webLogin.headers.get('set-cookie').split(';')[0];
    assert.equal((await post(base,'admin-miniapp/report',{},{Cookie:webCookie})).status,401);
    assert.equal((await post(base,'admin-miniapp/report',{},{...headers,Origin:'https://example.com'})).status,403);
    assert.equal((await fetch(base+'/api/bootstrap',{headers:{Cookie:'session='+session}})).status,401);
    assert.equal((await post(base,'admin-miniapp/report',{date:'2026-02-30'},headers)).status,400);
    const data=await (await post(base,'admin-miniapp/report',{},headers)).json();
    assert.deepEqual(Object.keys(data).sort(),['journal','products','report','suppliers']);
    assert.deepEqual(data.products.find(product=>product.id===2).flavor_options.map(option=>option.stock),[5,9]);
    assert.ok(data.journal.length>0);
    const period=await (await post(base,'admin-miniapp/report',{period:'year',includeLists:false},headers)).json();
    assert.deepEqual(Object.keys(period),['report']);
    assert.equal(period.report.labels.length,12);
    const [webPanel,screen,compact]=await Promise.all(['/', '/admin-miniapp', '/admin-miniapp/compact'].map(path=>fetch(base+path)));
    assert.equal(screen.status,200);
    assert.equal(screen.headers.get('x-frame-options'),null);
    assert.match(screen.headers.get('content-security-policy'),/frame-ancestors https:\/\/web\.telegram\.org/);
    assert.equal(webPanel.headers.get('x-frame-options'),'DENY');
    assert.equal(await screen.text(),await webPanel.text());
    assert.match(await compact.text(),/autocomplete="current-password"/);

    const bootstrap=await fetch(base+'/api/bootstrap',{headers});
    assert.equal(bootstrap.status,200);
    const {user}=await bootstrap.json();
    assert.equal(user.username,'admin');
    assert.equal((await post(base,'categories',{name:'Через Telegram'},headers)).status,403);
    const writeHeaders={...headers,'X-CSRF-Token':user.csrf};
    assert.equal((await post(base,'categories',{name:'Через Telegram'},writeHeaders)).status,201);
    const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0a0AAAAASUVORK5CYII=';
    const upload=await post(base,'images',{image},writeHeaders);
    assert.equal(upload.status,201);
    const {image:mediaPath}=await upload.json();
    assert.equal((await fetch(base+mediaPath)).status,404);
    const asset=await fetch(base+mediaPath,{headers});
    assert.equal(asset.status,200);
    assert.equal(asset.headers.get('cache-control'),'private, no-store');
    const logout=await post(base,'auth/logout',{},writeHeaders);
    assert.equal(logout.status,200);
    assert.equal(logout.headers.get('set-cookie'),null);
    assert.equal((await fetch(base+'/api/bootstrap',{headers})).status,401);
    assert.equal((await fetch(base+mediaPath,{headers})).status,404);
    assert.equal((await post(base,'admin-miniapp/report',{},headers)).status,401);
    assert.equal((await fetch(base+'/api/auth/me',{headers:{Cookie:webCookie}})).status,200);

    const expired=await loginMiniapp(base);
    db.prepare('UPDATE sessions SET expires=0 WHERE token=?').run(digest('admin-miniapp-v2:'+expired));
    assert.equal((await post(base,'admin-miniapp/report',{},{Authorization:'Bearer '+expired})).status,401);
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
  const {server,db,notifier}=createApp({dbPath:join(directory,'shop.db'),botToken:storefrontToken,orderBotToken,orderChatId:'',orderManagerUsernames:'',
    telegramFetch:async (url,options)=>{
      if(url.endsWith('/getUpdates'))return Response.json({ok:true,result:[]});
      messages.push({url,body:JSON.parse(options.body)});
      return new Response(JSON.stringify({ok:true,result:{message_id:1}}));
    }});
  try {
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const base='http://127.0.0.1:'+server.address().port;
    insertAdmin(db);
    const session=await loginMiniapp(base);
    const alerts=async()=>{
      const response=await fetch(base+'/api/order-alerts',{headers:{Authorization:'Bearer '+session}});
      assert.equal(response.status,200);
      return response.json();
    };
    assert.equal((await fetch(base+'/api/order-alerts')).status,401);
    assert.deepEqual(await alerts(),{ids:[]});
    async function send(path,body,expected=200) {
      const headers=path.startsWith('admin-miniapp/')?{Authorization:'Bearer '+session}:{};
      const response=await post(base,path,body,headers);
      const data=await response.json();
      assert.equal(response.status,expected,JSON.stringify(data));
      return data;
    }
    const run=(action,payload,expected=200)=>send('admin-miniapp/action',{action,payload},expected);
    const stock=id=>db.prepare('SELECT stock FROM products WHERE id=?').get(id).stock;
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
    const getDoc=(kind,id)=>send('admin-miniapp/document',{kind,id});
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
    assert.deepEqual(await alerts(),{ids:[order.id]});
    const list=await send('admin-miniapp/orders',{});
    assert.deepEqual(list.orders[0].items,[{name:'Фонарь — Синий',price:550,quantity:1}]);
    assert.equal(list.orders[0].telegram_id,21);
    assert.equal(list.orders[0].total,650);
    assert.equal(list.orders[0].address,'Гагаринская');
    const {user}=await (await fetch(base+'/api/bootstrap',{headers:{Authorization:'Bearer '+session}})).json();
    const saveManager=managerTelegramId=>fetch(base+'/api/settings/shop',{
      method:'PATCH',headers:{Authorization:'Bearer '+session,'Content-Type':'application/json','X-CSRF-Token':user.csrf},
      body:JSON.stringify({managerTelegramId})
    });
    assert.equal((await saveManager('84')).status,200);
    await notifier.flush();
    await notifier.flush();
    assert.equal(messages.length,1);
    assert.equal(messages[0].url,`https://api.telegram.org/bot${orderBotToken}/sendMessage`);
    assert.equal(messages[0].body.chat_id,'84');
    await run('order',{id:order.id,from:'new',status:'accepted'});
    assert.deepEqual(await alerts(),{ids:[]});
    await run('order',{id:order.id,from:'new',status:'cancelled'},409);
    await run('order',{id:order.id,from:'accepted',status:'cancelled'});
    await run('order',{id:order.id,from:'accepted',status:'cancelled'});
    assert.equal(stock(id),6);

    assert.equal((await saveManager('85')).status,200);
    const next=await send('storefront/orders',{...checkout,request_key:'telegram-admin-next-test-order'},201);
    await notifier.flush();
    await notifier.flush();
    assert.deepEqual(messages.map(message=>message.body.chat_id),['84','85']);
    assert.match(messages[1].body.text,new RegExp('^Заказ #'+next.order.id+'\\n'));

    const report=await send('admin-miniapp/report',{});
    assert.equal(report.suppliers[0].name,'Маяк');
    assert.ok(report.journal.some(row=>row.type==='writeoff'&&row.document_id===writeoffId));
  } finally {
    await new Promise(resolve=>server.close(resolve));
    rmSync(directory,{recursive:true,force:true});
  }
});

test('only the configured manager can sign in through the admin bot, and changing the ID revokes access', async () => {
  const directory=mkdtempSync(join(tmpdir(),'shop-telegram-manager-'));
  const orderBotToken='1010000091:test-admin-link';
  const telegramCalls=[];
  const {server,db}=createApp({dbPath:join(directory,'shop.db'),botToken:storefrontToken,orderBotToken,
    telegramFetch:async (url,options)=>{
      const method=url.split('/').at(-1);
      if(method==='getUpdates')return Response.json({ok:true,result:[]});
      telegramCalls.push([method,JSON.parse(options.body)]);
      return Response.json(method==='getMe'?{ok:true,result:{username:'testadminbot'}}:{ok:false,error_code:403},{status:method==='getMe'?200:403});
    }});
  try {
    insertAdmin(db);
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const base='http://127.0.0.1:'+server.address().port;
    const init_data=storefrontData(71,orderBotToken);
    const launch=body=>post(base,'admin-miniapp/telegram-login',body);
    assert.equal((await launch({init_data})).status,403);
    const signed=await post(base,'admin-miniapp/login',{username:'admin',password});
    assert.equal(signed.status,200);
    const first=await signed.json();
    const headers={Authorization:'Bearer '+first.session,'X-CSRF-Token':first.csrf};
    const getStatus=headers=>fetch(base+'/api/bootstrap',{headers}).then(r=>r.status);
    const setManager=(managerTelegramId,headers)=>fetch(base+'/api/settings/shop',{
      method:'PATCH',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({managerTelegramId})
    });
    const oldToken='a'.repeat(64);
    db.prepare('INSERT INTO sessions VALUES (?,1,?,?)').run(digest('admin-miniapp:'+oldToken),'legacy',Date.now()+10000);
    assert.equal(await getStatus({Authorization:'Bearer '+oldToken}),401);
    // An existing shop with one administrator can use its saved manager ID immediately.
    db.prepare("UPDATE settings SET value=? WHERE key='shop'").run(JSON.stringify({managerTelegramId:'71'}));
    assert.equal((await launch({init_data:storefrontData(71)})).status,403);
    assert.equal((await launch({init_data:storefrontData(72,orderBotToken)})).status,403);
    assert.equal((await launch({init_data:storefrontData(71,orderBotToken,Math.floor(Date.now()/1000)-601)})).status,403);
    const login=await launch({init_data});
    assert.equal(login.status,200);
    const auto=await login.json();
    assert.notEqual(auto.session,first.session);
    const autoHeaders={Authorization:'Bearer '+auto.session,'X-CSRF-Token':auto.csrf};
    assert.equal(await getStatus(autoHeaders),200);
    assert.equal((await setManager('72',autoHeaders)).status,403);
    assert.equal((await post(base,'admin-miniapp/manager-contact',{init_data:storefrontData(72,orderBotToken)},autoHeaders)).status,403);
    assert.equal((await post(base,'admin-miniapp/manager-contact',{init_data},autoHeaders)).status,200);
    const {shop}=await fetch(base+'/api/bootstrap',{headers}).then(r=>r.json());
    assert.equal(shop.managerTelegramId,'71');
    assert.equal(shop.managerTelegramUsername,'testmanager');
    const diagnostic=await post(base,'order-notifications/test',{},headers).then(r=>r.json());
    assert.equal(diagnostic.ok,false);
    assert.equal(diagnostic.botUsername,'testadminbot');
    assert.match(diagnostic.error,/\/start/);
    assert.equal(telegramCalls[1][1].chat_id,'71');

    assert.equal(shop.managerSessionVersion,undefined);
    assert.equal((await setManager('72',headers)).status,200);
    const updated=await fetch(base+'/api/bootstrap',{headers}).then(r=>r.json());
    assert.equal(updated.shop.managerTelegramUsername,'');
    assert.equal((await launch({init_data})).status,403);
    assert.equal((await launch({init_data:storefrontData(72,orderBotToken)})).status,200);
    assert.equal(await getStatus(autoHeaders),401);
    assert.equal((await setManager('71',headers)).status,200);
    assert.equal(await getStatus(autoHeaders),401);
    assert.equal((await launch({init_data})).status,200);
    assert.equal((await setManager('',headers)).status,200);
    assert.equal((await launch({init_data})).status,403);
    assert.equal(await getStatus(headers),200);
  } finally {
    await new Promise(resolve=>server.close(resolve));
    rmSync(directory,{recursive:true,force:true});
  }
});

test('dated stock documents use the requested day for accounting and default to generic parties', async () => {
  const directory=mkdtempSync(join(tmpdir(),'shop-dated-documents-'));
  const {server,db}=createApp({dbPath:join(directory,'shop.db')});
  try {
    insertAdmin(db);
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const base='http://127.0.0.1:'+server.address().port;
    const session=await loginMiniapp(base);
    const headers={Authorization:'Bearer '+session};
    const run=async (action,payload,status=200)=>{
      const response=await post(base,'admin-miniapp/action',{action,payload},headers);
      const data=await response.json();
      assert.equal(response.status,status,JSON.stringify(data));
      return data;
    };
    const {id:product}=await run('product',{name:'Лампа',category:'Для дома',price:400,cost:120,request_key:'dated-lamp'});
    const {id:purchase}=await run('document',{kind:'purchase',posted:true,paid:240,request_key:'dated-purchase',
      document_date:'2026-04-04',items:[{product_id:product,cost:120,quantity:2}]});
    assert.equal(db.prepare('SELECT supplier FROM purchases WHERE id=?').get(purchase).supplier,'Оптовый магазин');
    const sale={kind:'sale',customer:' ',posted:true,paid:400,request_key:'dated-sale',
      document_date:'2026-04-23',items:[{product_id:product,price:400,quantity:1}]};
    await run('document',{...sale,document_date:'2026-02-31'},400);
    const {id}=await run('document',sale);
    assert.equal(db.prepare('SELECT customer FROM sales WHERE id=?').get(id).customer,'Розничный покупатель');
    await run('document-date',{kind:'sale',id,document_date:'2026-04-24'});
    assert.equal(db.prepare('SELECT stock FROM products WHERE id=?').get(product).stock,1);
    const {report,journal}=await post(base,'admin-miniapp/report',{period:'month',date:'2026-04-01'},headers).then(r=>r.json());
    assert.equal(report.buckets[22].revenue,0);
    assert.equal(report.buckets[23].revenue,400);
    assert.ok(journal.some(row=>row.type==='sale'&&row.date==='2026-04-23T21:00:00.000Z'));
    const payment=db.prepare('SELECT t.created_at FROM transactions t JOIN sales s ON s.transaction_id=t.id WHERE s.id=?').get(id);
    assert.equal(payment.created_at,'2026-04-23T21:00:00.000Z');
    await run('product-sort',{id:product,sort_order:7});
    assert.equal(db.prepare('SELECT sort_order FROM products WHERE id=?').get(product).sort_order,7);
  } finally {
    await new Promise(resolve=>server.close(resolve));
    rmSync(directory,{recursive:true,force:true});
  }
});
