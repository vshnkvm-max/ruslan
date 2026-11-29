import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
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

const reportToken='test:read-only-admin';
const storefrontToken='test:storefront';
function signedData(token,id,age=0) {
  const params=new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)-age),user:JSON.stringify({id})});
  const text=[...params].sort(([a],[b])=>a.localeCompare(b)).map(([key,value])=>key+'='+value).join('\n');
  const secret=createHmac('sha256','WebAppData').update(token).digest();
  params.set('hash',createHmac('sha256',secret).update(text).digest('hex'));
  return params.toString();
}

test('reports require signed data from the dedicated bot and grant no admin session', async () => {
  const directory=mkdtempSync(join(tmpdir(),'shop-telegram-report-'));
  const {server,db}=createApp({dbPath:join(directory,'shop.db'),botToken:storefrontToken,
    adminBotToken:reportToken,adminTelegramIds:'42, 83'});
  try {
    insertTestFixtures(db);
    db.prepare('UPDATE products SET flavors=?,flavor_details=? WHERE id=2').run(
      '["Тёплый свет","Холодный свет"]',
      '{"tracked":true,"options":[{"name":"Тёплый свет","stock":5,"markup":0},{"name":"Холодный свет","stock":9,"markup":0}]}'
    );
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const base='http://127.0.0.1:'+server.address().port;
    const valid=signedData(reportToken,42);
    const access=body=>fetch(base+'/api/admin-miniapp/report',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
    });
    for(const init_data of ['',signedData(storefrontToken,42),signedData(reportToken,43),signedData(reportToken,42,90000)]){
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
    const period=await (await access({init_data:valid,period:'year',includeLists:false})).json();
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
