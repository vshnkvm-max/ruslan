import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createECDH, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import webPush from 'web-push';
import { createApp } from '../server.js';
import { digest } from '../lib/auth.js';
import { createOrderNotifier } from '../lib/order-notifications.js';
import { mergeVariantList, parseVariantList } from '../public/variant-bulk.js';
const directory = mkdtempSync(join(tmpdir(), 'shop-checkout-')), botToken = 'test-only:main-bot';
let app, base;
const pushAttempts = [], telegramCalls = [];
let telegramUpdates = [];
function signedUser(id = 702, date = Math.floor(Date.now() / 1000)) {
  const params = new URLSearchParams({ user: JSON.stringify({ id, first_name: 'Покупатель', username: 'buyer' }), auth_date: String(date), query_id: 'test' });
  const text = [...params].sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => `${key}=${value}`).join('\n');
  params.set('hash', createHmac('sha256', createHmac('sha256', 'WebAppData').update(botToken).digest()).update(text).digest('hex'));
  return params.toString();
}
before(async () => {
  app = createApp({ dbPath: join(directory, 'shop.db'), botToken, telegramFetch: async (url, options) => {
    const method = url.split('/').at(-1), payload = JSON.parse(options.body);
    telegramCalls.push({ method, payload });
    const result = method === 'getUpdates' ? telegramUpdates.filter(update => update.update_id >= payload.offset) : {};
    return { ok: true, json: async () => ({ ok: true, result }) };
  }, pushSend: async (subscription, payload, options) => {
    const wire = webPush.generateRequestDetails(subscription, payload, options);
    assert.equal(wire.headers['Content-Encoding'], 'aes128gcm');
    pushAttempts.push({ path: new URL(subscription.endpoint).pathname, payload: JSON.parse(payload) });
    if (subscription.endpoint.endsWith('/expired')) throw Object.assign(new Error(), {statusCode:410});
    if (pushAttempts.filter(attempt => attempt.path === '/retry').length === 1) throw Object.assign(new Error(), {statusCode:503});
  } });
  app.db.prepare("INSERT INTO admins(id,username,password) VALUES (1,'admin','unused')").run();
  app.db.prepare('INSERT INTO sessions VALUES (?,1,?,?)').run(digest('a'.repeat(64)), 'csrf', Date.now() + 1000000);
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => { await new Promise(resolve => app.server.close(resolve)); rmSync(directory, { recursive: true, force: true }); });
async function request(path, method, body, admin = false) {
  const response = await fetch(base + '/api' + path, { method, headers: { 'Content-Type': 'application/json', ...(admin ? { Cookie: 'session=' + 'a'.repeat(64), 'X-CSRF-Token': 'csrf' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, data: await response.json(), headers: response.headers };
}
const product = (stock = 5, price = 200) => Number(app.db.prepare("INSERT INTO products(name,sku,category,price,cost,stock,image) VALUES ('Товар',?,'',?,50,?,'')").run(randomUUID(), price, stock).lastInsertRowid);
const stock = id => app.db.prepare('SELECT stock FROM products WHERE id=?').get(id).stock;
const bodyFor = (id, quantity = 2) => ({ init_data: signedUser(), request_key: randomUUID(), items: [{ product_id: id, quantity, price: 200 }] });
test('checkout authenticates signed Telegram data; invalid and expired identities cannot create orders', async () => {
  const body = bodyFor(product());
  for (const init_data of ['', signedUser().replace('buyer', 'attacker'), signedUser(702, 1)]) assert.equal((await request('/storefront/orders', 'POST', { ...body, init_data })).status, 401);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM orders').get().n, 0);
});
test('server prices, snapshots and stock are atomic; duplicate and concurrent confirmations return one order', async () => {
  const id = product(), body = bodyFor(id);
  const results = await Promise.all([request('/storefront/orders', 'POST', body), request('/storefront/orders', 'POST', body)]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 201]);
  assert.equal(results[0].data.order.id, results[1].data.order.id); assert.equal(results[0].data.order.total, 400); assert.equal(stock(id), 3);
  const bootstrap = (await request('/bootstrap', 'GET', undefined, true)).data;
  const order = bootstrap.orders.find(o => o.id === results[0].data.order.id);
  assert.equal(order.status, 'new'); assert.equal(order.customer_name, 'Покупатель'); assert.equal(order.items[0].cost, 50);
  assert.equal(bootstrap.orderNotifications.pending, 1); assert.equal(bootstrap.orderNotifications.configured, false);
  const another = await request('/storefront/orders', 'POST', { ...body, init_data: signedUser(703) });
  assert.equal(another.status, 201); assert.notEqual(another.data.order.id, order.id); assert.equal(stock(id), 1);
});
test('checkout receipts show the configured manager ID on success and retry', async () => {
  const orderBody = bodyFor(product());
  const create = () => request('/storefront/orders', 'POST', orderBody);
  const first = await create();
  assert.equal(first.status, 201);
  assert.equal(first.data.order.manager_telegram_id, undefined);
  const {shop} = (await request('/bootstrap', 'GET', undefined, true)).data;
  shop.name = 'Тестовый магазин';
  const save = settings => request('/settings/shop', 'PATCH', settings, true);
  assert.equal((await save({...shop, managerTelegramId: '@manager'})).status, 400);
  const managerTelegramId = '1234567890123';
  assert.equal((await save({...shop, managerTelegramId: `  ${managerTelegramId}\u00a0 `})).status, 200);
  assert.equal((await save(shop)).status, 200);
  assert.equal((await request('/storefront', 'GET')).data.shop.managerTelegramId, undefined);
  const retried = await create();
  assert.equal(retried.status, 200);
  assert.equal(retried.data.order.manager_telegram_id, managerTelegramId);
  const anotherBody = bodyFor(product());
  const another = await request('/storefront/orders', 'POST', anotherBody);
  assert.equal(another.status, 201);
  assert.equal(another.data.order.manager_telegram_id, managerTelegramId);
  assert.equal((await request('/orders/' + first.data.order.id, 'PATCH', {status:'cancelled'}, true)).status, 200);
  assert.equal((await create()).data.order.manager_telegram_id, undefined);
  assert.equal((await save({...shop, managerTelegramId: ''})).status, 200);
  assert.equal((await request('/storefront/orders', 'POST', anotherBody)).data.order.manager_telegram_id, undefined);
});
test('rejects changed prices, hidden/archived products and insufficient stock without partial reservation', async () => {
  const id = product(1), body = bodyFor(id), other = product();
  for (const items of [body.items, [{ product_id: id, quantity: 1, price: 1 }], [{ product_id: other, quantity: 1, price: 200 }, ...body.items]]) {
    assert.equal((await request('/storefront/orders', 'POST', { ...body, items })).status, 409);
    assert.equal(stock(id), 1); assert.equal(stock(other), 5);
  }
  for (const column of ['visible', 'active']) {
    app.db.prepare(`UPDATE products SET ${column}=0 WHERE id=?`).run(other);
    assert.equal((await request('/storefront/orders', 'POST', bodyFor(other, 1))).status, 409);
    app.db.prepare(`UPDATE products SET ${column}=1 WHERE id=?`).run(other);
  }
  for (const items of [[], [null], [{ product_id: id, quantity: -1, price: 200 }], [{ product_id: id, quantity: 1.5, price: 200 }], [body.items[0], body.items[0]]]) assert.equal((await request('/storefront/orders', 'POST', { ...body, items })).status, 400);
});
test('retry after selling the last item returns saved order; cancellation restores only once and reinstatement reserves again', async () => {
  const id = product(2), body = bodyFor(id), created = await request('/storefront/orders', 'POST', body), order = created.data.order.id;
  assert.equal(stock(id), 0); assert.equal((await request('/storefront/orders', 'POST', body)).data.order.id, order);
  for (const status of ['accepted', 'completed']) { assert.equal((await request('/orders/' + order, 'PATCH', { status }, true)).status, 200); assert.equal(stock(id), 0); }
  for (let i = 0; i < 2; i++) { assert.equal((await request('/orders/' + order, 'PATCH', { status: 'cancelled' }, true)).status, 200); assert.equal(stock(id), 2); }
  app.db.prepare('UPDATE products SET stock=1 WHERE id=?').run(id);
  assert.equal((await request('/orders/' + order, 'PATCH', { status: 'new' }, true)).status, 409); assert.equal(stock(id), 1);
  app.db.prepare('UPDATE products SET stock=2 WHERE id=?').run(id);
  await request('/orders/' + order, 'PATCH', { status: 'new' }, true); assert.equal(stock(id), 0);
  await request('/orders/' + order, 'DELETE', undefined, true); assert.equal(stock(id), 2);
  assert.equal((await request('/orders/' + order, 'DELETE', undefined, true)).status, 404); assert.equal(stock(id), 2);
});
test('blocked customer cannot order and matching usernames never merge different Telegram identities', async () => {
  const customer = app.db.prepare('SELECT * FROM customers WHERE telegram_id=702').get();
  app.db.prepare('UPDATE customers SET banned=1 WHERE id=?').run(customer.id);
  assert.equal((await request('/storefront/orders', 'POST', bodyFor(product()))).status, 403);
  app.db.prepare('UPDATE customers SET banned=0 WHERE id=?').run(customer.id);
  assert.equal(app.db.prepare("SELECT COUNT(*) AS n FROM customers WHERE username='buyer'").get().n, 2);
});
test('outbox survives delivery failure and resumes from each confirmed message without delaying checkout', async () => {
  const first = app.db.prepare('SELECT order_id FROM order_notifications ORDER BY order_id LIMIT 1').get().order_id;
  app.db.prepare('UPDATE order_notifications SET messages=? WHERE order_id=?').run(JSON.stringify(['part one', 'part two']), first);
  let count = 0;
  const sent = [], notifier = createOrderNotifier(app.db, { token: 'separate:test-token', chatId: '1234', fetchImpl: async (url, options) => {
    assert.match(url, /botseparate:test-token\/sendMessage$/); assert.equal(JSON.parse(options.body).chat_id, '1234');
    count++; if (count === 2) throw new Error('network failure'); sent.push(JSON.parse(options.body).text);
    return { ok: true, json: async () => ({ ok: true }) };
  } });
  await notifier.flush(); notifier.stop();
  let notification = app.db.prepare('SELECT * FROM order_notifications WHERE order_id=?').get(first);
  assert.equal(notification.sent_count, 1); assert.equal(notification.delivered_at, null); assert.equal(notification.attempts, 1); assert.ok(notification.next_attempt_at > Date.now());
  assert.doesNotMatch(notification.last_error, /token|network/);
  app.db.prepare('UPDATE order_notification_deliveries SET next_attempt_at=0 WHERE order_id=?').run(first);
  const restarted = createOrderNotifier(app.db, { token: 'separate:test-token', chatId: '1234', fetchImpl: async (url, options) => { sent.push(JSON.parse(options.body).text); return { ok: true, json: async () => ({ ok: true }) }; } });
  await restarted.flush(); restarted.stop();
  notification = app.db.prepare('SELECT * FROM order_notifications WHERE order_id=?').get(first);
  assert.ok(notification.delivered_at); assert.deepEqual(sent.filter(text => text.startsWith('part ')).map(text => text.split('\n')[0]), ['part one', 'part two']);
});

test('hiding a variant preserves stock and blocks it in the public catalog and in a stale cart', async () => {
  const id = product(5);
  app.db.prepare('UPDATE products SET flavors=?,flavor_details=? WHERE id=?').run(
    JSON.stringify(['Белый','Зелёный']),
    JSON.stringify({tracked:true,options:[{name:'Белый',stock:3,markup:0},{name:'Зелёный',stock:2,markup:0}]}),
    id
  );
  const visibility = (name,visible) => request(`/products/${id}/flavor-visibility`,'PATCH',{name,visible},true);
  const publicProduct = async () => (await request('/storefront','GET')).data.products.find(p=>p.id===id);
  assert.equal((await visibility('Белый',false)).status,200);
  assert.deepEqual((await publicProduct()).flavors,['Зелёный']);
  assert.equal((await publicProduct()).stock,2);
  const body = bodyFor(id,1);
  body.items[0].flavor='Белый';
  assert.equal((await request('/storefront/orders','POST',body)).status,409);
  assert.equal(stock(id),5);
  assert.equal((await visibility('Зелёный',false)).status,200);
  assert.equal(await publicProduct(),undefined);
  assert.equal((await visibility('Белый',true)).status,200);
  assert.deepEqual((await publicProduct()).flavors,['Белый']);
  assert.equal((await publicProduct()).stock,3);
});

test('configured flavors reserve shared stock and remain in the order after the catalog changes', async () => {
  const id = product(3);
  const edit = {name:'Товар',category:'',price:200,cost:50,active:true,description:'',flavors:[' Мята ','Ягода']};
  assert.equal((await request('/products/' + id,'PATCH',edit,true)).status,200);
  const {data:catalog} = await request('/storefront','GET');
  assert.deepEqual(catalog.products.find(item=>item.id===id).flavors,['Мята','Ягода']);
  assert.equal((await request('/products/' + id,'PATCH',{...edit,flavors:['Мята','мята']},true)).status,400);
  const body = { ...bodyFor(id), init_data:signedUser(1901) };
  const mint = {...body.items[0],flavor:'Мята'};
  const berry = {...mint,flavor:'Ягода',quantity:1};
  for (const items of [body.items,[{...mint,flavor:'Неизвестный вкус'}],[mint,{...berry,quantity:2}]]){
    assert.equal((await request('/storefront/orders','POST',{...body,items})).status,409);
    assert.equal(stock(id),3);
  }
  assert.equal((await request('/storefront/orders','POST',{...body,items:[mint,mint]})).status,400);
  const payload = {...body,items:[mint,berry]};
  const created = await request('/storefront/orders','POST',payload);
  assert.equal(created.status,201);
  const order = created.data.order;
  assert.deepEqual(order.items.map(item=>[item.name,item.quantity]),[['Товар — Мята',2],['Товар — Ягода',1]]);
  assert.equal(stock(id),0);
  assert.equal((await request('/products/' + id,'PATCH',{...edit,flavors:[]},true)).status,200);
  const retry = await request('/storefront/orders','POST',payload);
  assert.deepEqual(retry.data.order.items,order.items);
  assert.equal((await request('/orders/' + order.id,'PATCH',{status:'cancelled'},true)).status,200);
  assert.equal(stock(id),3);
});

test('purchases stock and price flavors independently and reverse only the recorded quantities', async () => {
  const id = product(1);
  const purchase = {
    supplier:'Поставщик', paid:0, request_key:randomUUID(), posted:false,
    items:[{product_id:id,quantity:999,cost:60,flavors:[
      {name:'Мята',quantity:2,markup:30},{name:'Арбуз',quantity:5,markup:-20}
    ]}]
  };
  const catalog = async () => (await request('/storefront','GET')).data.products.find(item=>item.id===id);
  const stocks = async () => (await catalog()).flavor_options.map(({name,stock,markup})=>[name,stock,markup]);
  const draft = await request('/purchases','POST',purchase,true);
  assert.equal(draft.status,201);
  assert.equal(stock(id),1);
  assert.deepEqual(await stocks(),[]);
  const hideEmptyMint=()=>request('/products/'+id+'/flavors','PATCH',{name:'Мята'},true);
  const adminFlavors=async()=> (await request('/bootstrap','GET',undefined,true)).data.products.find(item=>item.id===id).flavor_options;
  assert.equal((await hideEmptyMint()).status,200);
  assert.equal((await adminFlavors()).find(option=>option.name==='Мята').hide_empty,true);
  const path = '/purchases/'+draft.data.id;
  const posted = {...purchase,posted:true};
  assert.equal((await request(path,'PATCH',posted,true)).status,200);
  assert.equal((await request(path,'PATCH',posted,true)).status,200);
  assert.equal(stock(id),8);
  assert.equal((await catalog()).unassigned_stock,1);
  const document = (await request('/bootstrap','GET',undefined,true)).data.purchases.find(item=>item.id===draft.data.id);
  assert.equal(document.items[0].quantity,7);
  assert.equal(document.total,420);
  assert.deepEqual(await stocks(),[['Мята',2,30],['Арбуз',5,-20]]);
  assert.equal((await hideEmptyMint()).status,409);
  assert.equal((await adminFlavors()).find(option=>option.name==='Мята').hide_empty,undefined);

  const mint={product_id:id,flavor:'Мята',quantity:2,price:230};
  const melon={product_id:id,flavor:'Арбуз',quantity:1,price:180};
  const buy = items => request('/storefront/orders','POST',{init_data:signedUser(1902),request_key:randomUUID(),items});
  assert.equal((await buy([melon,{...mint,quantity:3}])).status,409);
  assert.equal((await buy([{...mint,price:200}])).status,409);
  assert.deepEqual(await stocks(),[['Мята',2,30],['Арбуз',5,-20]]);
  const bought=await buy([mint,melon,{product_id:id,quantity:1,price:200}]);
  assert.equal(bought.status,201);
  assert.equal(bought.data.order.total,840);
  assert.deepEqual(await stocks(),[['Арбуз',4,-20]]);
  assert.equal((await catalog()).unassigned_stock,0);
  assert.equal((await request(path,'DELETE',undefined,true)).status,409);
  const cancel = status => request('/orders/'+bought.data.order.id,'PATCH',{status},true);
  assert.equal((await cancel('cancelled')).status,200);
  assert.deepEqual(await stocks(),[['Мята',2,30],['Арбуз',5,-20]]);
  assert.equal((await cancel('new')).status,200);
  assert.equal((await cancel('cancelled')).status,200);

  const sale=await request('/sales','POST',{customer:'Покупатель',paid:0,posted:true,request_key:randomUUID(),
    items:[{product_id:id,quantity:5,price:180,flavors:[{name:'Арбуз',quantity:5}]}]},true);
  assert.equal(sale.status,201);
  assert.deepEqual(await stocks(),[['Мята',2,30]]);
  assert.equal((await request('/sales/'+sale.data.id,'DELETE',undefined,true)).status,200);
  assert.equal((await request(path,'DELETE',undefined,true)).status,200);
  assert.equal(stock(id),1);
  assert.deepEqual(await stocks(),[]);
});

test('pasting a removed draft flavor restores its catalog name and markup', () => {
  const known=[{name:'Мята',stock:0,markup:45}];
  const {entries,errors}=parseVariantList('мята 2\nЧерника 1',known);
  assert.deepEqual(errors,[]);
  assert.equal(entries[0].option,known[0]);
  assert.deepEqual(mergeVariantList([],entries),[
    {name:'Мята',stock:0,markup:45,originalMarkup:45,quantity:2},
    {name:'Черника',stock:0,markup:0,originalMarkup:0,quantity:1}
  ]);
});

test('validates and preserves the meeting date in the order, history and manager notification', async () => {
  const id = product();
  const body = {...bodyFor(id),init_data:signedUser(1902)};
  const day = offset => new Date(Date.now()+offset*86400000).toLocaleDateString('sv-SE',{timeZone:'Europe/Moscow'});
  for (const meeting_date of ['2000-01-01','2099-02-30','2099-1-10','',19000101,day(3),day(30)]){
    assert.equal((await request('/storefront/orders','POST',{...body,meeting_date})).status,400);
  }
  assert.equal(stock(id),5);
  const meeting_date = day(2);
  const created = await request('/storefront/orders','POST',{...body,meeting_date});
  assert.equal(created.status,201);
  const order = created.data.order;
  assert.equal(order.meeting_date,meeting_date);
  const retry = await request('/storefront/orders','POST',{...body,meeting_date:'2000-01-01'});
  assert.equal(retry.status,200);
  assert.equal(retry.data.order.meeting_date,meeting_date);
  const history = await request('/storefront/orders/'+order.id,'POST',{init_data:body.init_data});
  assert.equal(history.data.order.meeting_date,meeting_date);
  const text = JSON.parse(app.db.prepare('SELECT messages FROM order_notifications WHERE order_id=?').get(order.id).messages).join('\n');
  assert.ok(text.includes('Дата встречи: '+meeting_date.split('-').reverse().join('.')));
  assert.ok(text.includes('К ОПЛАТЕ: 400 ₽ наличными'));
});

test('checkout validates delivery and charges the saved metro fee once per order', async () => {
  const id = product(10);
  const extra = product(10);
  const body = {...bodyFor(id),init_data:signedUser(1903),items:[
    {product_id:id,quantity:2,price:200},{product_id:extra,quantity:1,price:200}
  ]};
  const catalog = (await request('/storefront','GET')).data;
  assert.equal(catalog.metro_delivery_fee,100);
  assert.equal(catalog.balance_spend_step,50);
  assert.deepEqual(catalog.metro_lines.map(line=>line.stations.length),[9,5]);
  assert.deepEqual(catalog.metro_lines.map(line=>line.color),['red','green']);
  for (const invalid of [
    {delivery_method:'delivery'},
    {delivery_method:'metro'},
    {delivery_method:'metro',delivery_location:'Несуществующая станция'},
    {delivery_method:'metro',delivery_location:'а'.repeat(121)},
    {delivery_method:'address',delivery_location:'   '},
    {delivery_method:'address',delivery_location:'улица\nквартира'}
  ]) {
    assert.equal((await request('/storefront/orders','POST',{...body,...invalid})).status,400);
  }
  const stale = await request('/storefront/orders','POST',{...body,delivery_method:'metro',delivery_location:'Площадь Маркса',delivery_fee:0});
  assert.equal(stale.status,409);
  assert.equal(stock(id),10);
  assert.equal(stock(extra),10);

  for (const [method,location,delivery,address,fee] of [
    ['pickup',undefined,'Самовывоз','',0],
    ['metro','  Площадь Маркса  ','Доставка по метро','Площадь Маркса',100],
    ['address','ул. Ленина, 10, кв. 4','Доставка по адресу','ул. Ленина, 10, кв. 4',0]
  ]) {
    const payload = {...body,request_key:randomUUID(),delivery_method:method,delivery_location:location,delivery_fee:fee};
    const created = await request('/storefront/orders','POST',payload);
    assert.equal(created.status,201);
    const order = created.data.order;
    assert.equal(order.delivery,delivery);
    assert.equal(order.address,address);
    assert.equal(order.delivery_fee,fee);
    assert.equal(order.payable,600+fee);
    const retry = await request('/storefront/orders','POST',{...payload,delivery_method:'pickup',delivery_fee:0});
    assert.equal(retry.status,200);
    assert.equal(retry.data.order.id,order.id);
    assert.equal(retry.data.order.delivery,delivery);
    assert.equal(retry.data.order.address,address);
    assert.equal(retry.data.order.delivery_fee,fee);
    assert.equal(retry.data.order.payable,600+fee);
    const history = await request('/storefront/orders/'+order.id,'POST',{init_data:body.init_data});
    assert.equal(history.data.order.delivery,delivery);
    assert.equal(history.data.order.address,address);
    assert.equal(history.data.order.payable,600+fee);
    const messages = JSON.parse(app.db.prepare('SELECT messages FROM order_notifications WHERE order_id=?').get(order.id).messages).join('\n');
    assert.ok(messages.includes('Получение: '+delivery+(address?' · '+address:'')));
    if(fee){
      assert.ok(messages.includes('ДОСТАВКА: 100 ₽'));
      assert.ok(messages.includes('К ОПЛАТЕ: 700 ₽ наличными'));
      assert.equal((await request('/orders/'+order.id,'PATCH',{status:'completed'},true)).status,200);
      const bootstrap = (await request('/bootstrap','GET',undefined,true)).data;
      assert.equal(bootstrap.transactions.find(transaction=>transaction.id==='o'+order.id).amount,700);
      const balance = (await request('/storefront/transactions','POST',{init_data:body.init_data})).data;
      assert.equal(balance.items.find(item=>item.kind==='cashback'&&item.order_id===order.id).amount,30);
    }
  }
  assert.equal(stock(id),4);
  assert.equal(stock(extra),7);
  const profile = (await request('/storefront/profile','POST',{init_data:body.init_data})).data;
  assert.equal(profile.stats.total,1900);
});

test('quick order decisions cannot overwrite a decision made in another session', async () => {
  const productId = product();
  const created = await request('/storefront/orders', 'POST', { ...bodyFor(productId, 1), init_data: signedUser(809) });
  assert.equal(created.status, 201);
  const path = '/orders/' + created.data.order.id;
  const decide = status => request(path, 'PATCH', { status, expected_status: 'new' }, true);
  assert.equal((await decide('accepted')).status, 200);
  assert.equal((await decide('accepted')).status, 200);
  assert.equal((await decide('cancelled')).status, 409);
  assert.equal(stock(productId), 4);
  assert.equal((await request(path, 'PATCH', { status: 'cancelled' }, true)).status, 200);
  assert.equal(stock(productId), 5);
});

test('transfer charges per unit, preserves the fee on retry and includes it in order totals', async () => {
  const productId = product();
  const anotherId = product();
  const initData = signedUser(2017);
  const payload = {
    ...bodyFor(productId, 2), init_data:initData, payment_method:'transfer', delivery_method:'metro',
    delivery_location:'Заельцовская', delivery_fee:100,
    items:[{product_id:productId,quantity:2,price:200},{product_id:anotherId,quantity:1,price:200}]
  };
  const catalog = await request('/storefront','GET');
  assert.equal(catalog.data.transfer_fee_per_item,50);
  assert.equal((await request('/storefront/orders','POST',{...payload,payment_method:'unknown'})).status,400);
  assert.equal((await request('/storefront/orders','POST',{...payload,transfer_fee:100})).status,409);
  assert.equal(stock(productId),5);
  const created = await request('/storefront/orders','POST',{...payload,transfer_fee:150});
  assert.equal(created.status,201);
  const order = created.data.order;
  assert.equal(order.payment_method,'transfer');
  assert.equal(order.transfer_fee,150);
  assert.equal(order.total,600);
  assert.equal(order.payable,850);
  const retried = await request('/storefront/orders','POST',{...payload,payment_method:'cash',transfer_fee:0});
  assert.equal(retried.status,200);
  assert.deepEqual(retried.data.order,order);
  const customerOrder = await request('/storefront/orders/'+order.id,'POST',{init_data:initData});
  assert.equal(customerOrder.data.order.payable,850);
  assert.equal(customerOrder.data.order.payment_method,'transfer');
  const message = app.db.prepare('SELECT messages FROM order_notifications WHERE order_id=?').get(order.id).messages;
  assert.match(message,/КОМИССИЯ ЗА ПЕРЕВОД: 150 ₽/);
  assert.match(message,/К ОПЛАТЕ: 850 ₽ переводом/);
  assert.equal((await request('/orders/'+order.id,'PATCH',{status:'completed'},true)).status,200);
  const {transactions} = (await request('/bootstrap','GET',undefined,true)).data;
  assert.equal(transactions.find(row=>row.id==='o'+order.id).amount,850);
  const cash = await request('/storefront/orders','POST',{...payload,request_key:randomUUID(),payment_method:'cash',transfer_fee:0});
  assert.equal(cash.status,201);
  assert.equal(cash.data.order.payable,700);
});

test('checkout uses current payment settings and retains the original fee on duplicate requests', async () => {
  const save = body => request('/settings/payment', 'PATCH', body, true);
  const payment = { cash: false, transfer: true, mode: 'percent', value: 2.67 };
  for (const invalid of [{ cash: false, transfer: false }, { value: 101 }, { value: 2.678 }, { value: '2.67' }]) {
    assert.equal((await save({ ...payment, ...invalid })).status, 400);
  }
  assert.equal((await request('/settings/payment', 'PATCH', payment)).status, 401);
  assert.equal((await save(payment)).status, 200);
  assert.deepEqual((await request('/storefront', 'GET')).data.payment, payment);
  const id = product(6);
  const payload = { ...bodyFor(id), init_data: signedUser(9410), delivery_method: 'metro', delivery_location: 'Речной вокзал' };
  const submit = patch => request('/storefront/orders', 'POST', { ...payload, ...patch });
  assert.equal((await submit({ payment_method: 'cash', transfer_fee: 0 })).status, 409);
  assert.equal((await submit({ payment_method: 'transfer', transfer_fee: 100 })).status, 409);
  assert.equal(stock(id), 6);
  const created = await submit({ payment_method: 'transfer', transfer_fee: 11 });
  assert.equal(created.status, 201);
  assert.equal(created.data.order.payable, 511);
  assert.equal((await save({ ...payment, cash: true, transfer: false })).status, 200);
  assert.deepEqual((await submit({ payment_method: 'transfer', transfer_fee: 11 })).data.order, created.data.order);
  assert.equal((await submit({ request_key: randomUUID(), payment_method: 'transfer' })).status, 409);
  const cash = await submit({ request_key: randomUUID() });
  assert.equal(cash.status, 201);
  assert.equal(cash.data.order.payment_method, 'cash');
  assert.equal(cash.data.order.transfer_fee, 0);
  assert.equal((await save({ cash: true, transfer: true, mode: 'per_item', value: 15 })).status, 200);
  const fixed = await submit({ request_key: randomUUID(), payment_method: 'transfer', transfer_fee: 30 });
  assert.equal(fixed.status, 201);
  assert.equal(fixed.data.order.payable, 530);
});

test('buyer bot only sends saved templates, with one message per checkout and actual order transition', async () => {
  const customerId = 9411;
  const chat = { type: 'private', id: customerId };
  const from = { id: customerId, first_name: '<Мира>', last_name: 'Ли', username: 'mirali' };
  const save = body => request('/settings/texts', 'PATCH', body, true);
  assert.equal((await request('/settings/texts', 'PATCH', { welcome: 'Текст' })).status, 401);
  assert.equal((await save({ welcomeButton: true, welcomeButtonUrl: 'http://example.test/miniapp' })).status, 400);
  const welcome = 'Привет, <b>{fullName}</b>!';
  const texts = {
    welcome, placed: 'Заказ #{orderId} оформлен: {customerName}',
    accepted: '  \n ', completed: 'Начислено {bonus}, баланс {bonus_balance}', cancelled: 'Заказ #{orderId} отменён',
    welcomeButton: true, welcomeButtonLabel: 'В магазин', welcomeButtonUrl: 'https://example.test/miniapp'
  };
  assert.equal((await save(texts)).status, 200);
  assert.equal((await request('/storefront', 'GET')).data.texts, undefined);
  const date = Math.floor(Date.now() / 1000);
  telegramUpdates = [
    { update_id: 1, message: { date: date - 100, text: '/start', from, chat } },
    { update_id: 2, message: { date, text: '/start', from, chat: { type: 'group', id: -1 } } },
    { update_id: 3, message: { date, text: '/start info', from, chat } }
  ];
  const messages = () => telegramCalls.filter(call => call.method === 'sendMessage').map(call => call.payload);
  // The background worker can poll just before these updates arrive and use its regular poll interval.
  const deadline=Date.now()+4500;
  while(!messages().length){
    await app.storefrontBot.tick();
    if(messages().length||Date.now()>=deadline)break;
    await delay(50);
  }
  assert.deepEqual(messages().map(message => message.text), ['Привет, <b>&lt;Мира&gt; Ли</b>!']);
  assert.deepEqual(messages()[0].reply_markup.inline_keyboard[0][0], { text: 'В магазин', web_app: { url: 'https://example.test/miniapp' } });
  assert.equal(messages()[0].chat_id, String(customerId));

  const body = { ...bodyFor(product(6)), init_data: signedUser(customerId) };
  const order = (await request('/storefront/orders', 'POST', body)).data.order;
  assert.equal((await request('/storefront/orders', 'POST', body)).status, 200);
  const update = (id, status, expected_status) => request('/orders/' + id, 'PATCH', { status, expected_status }, true);
  assert.equal((await update(order.id, 'accepted', 'new')).status, 200);
  assert.equal((await update(order.id, 'completed', 'accepted')).status, 200);
  assert.equal((await update(order.id, 'completed', 'accepted')).status, 200);
  await app.storefrontBot.tick();
  await app.storefrontBot.tick();
  const second = (await request('/storefront/orders', 'POST', { ...body, request_key: randomUUID() })).data.order;
  await app.storefrontBot.tick();
  assert.equal((await update(second.id, 'cancelled', 'new')).status, 200);
  await app.storefrontBot.tick();
  assert.deepEqual(messages().slice(1).map(message => message.text), [
    `Заказ #${order.id} оформлен: Покупатель`, 'Начислено 20, баланс 20',
    `Заказ #${second.id} оформлен: Покупатель`, `Заказ #${second.id} отменён`
  ]);
  assert.equal((await save({ welcome: '', placed: '', accepted: '', completed: '', cancelled: '' })).status, 200);
  assert.equal((await request('/storefront/orders', 'POST', { ...body, request_key: randomUUID() })).status, 201);
  await app.storefrontBot.tick();
  assert.equal(messages().length, 5);
});

test('loyalty keeps the checkout award and enforces the configured spending limit', async () => {
  const settings={mode:'per_item',percent:5,maxSpendPercent:20};
  assert.equal((await request('/settings/loyalty','PATCH',settings,true)).status,200);
  const id=product();
  app.db.prepare('UPDATE products SET cashback_points=32 WHERE id=?').run(id);
  const payload={...bodyFor(id),init_data:signedUser(9988)};
  assert.equal((await request('/storefront/orders','POST',{...payload,cashback_due:20})).status,409);
  assert.equal(stock(id),5);
  const first=await request('/storefront/orders','POST',{...payload,cashback_due:64});
  assert.equal(first.status,201);
  const {id:orderId}=first.data.order;
  app.db.prepare('UPDATE customers SET balance=100 WHERE telegram_id=?').run(9988);
  const excess=await request('/storefront/orders','POST',{...bodyFor(id),init_data:signedUser(9988),balance_spend:100});
  assert.equal(excess.status,400);
  assert.match(excess.data.error,/20%/);
  assert.equal(stock(id),3);
  assert.equal((await request('/settings/loyalty','PATCH',{mode:'percent',percent:10,maxSpendPercent:50},true)).status,200);
  app.db.prepare('UPDATE products SET cashback_points=0 WHERE id=?').run(id);
  assert.equal((await request('/orders/'+orderId,'PATCH',{status:'completed'},true)).status,200);
  assert.equal(app.db.prepare('SELECT balance FROM customers WHERE telegram_id=?').get(9988).balance,164);
  assert.equal((await request('/settings/loyalty','PATCH',{mode:'percent',percent:5,maxSpendPercent:50},true)).status,200);
});

test('delivery settings apply at checkout and popularity preserves category positions', async () => {
  const preferred=product(12), viewed=product(8);
  app.db.prepare("UPDATE products SET category='Для дома',sort_order=20 WHERE id=?").run(preferred);
  app.db.prepare("UPDATE products SET category='Для дома',sort_order=10,views=200 WHERE id=?").run(viewed);
  assert.equal((await request('/settings/delivery','PATCH',{fee:125,freeFrom:600},true)).status,200);
  const payload={...bodyFor(preferred),init_data:signedUser(99888),delivery_method:'address',delivery_location:'ул. Ленина, 10'};
  assert.equal((await request('/storefront/orders','POST',{...payload,delivery_fee:100})).status,409);
  assert.equal(stock(preferred),12);
  const charged=await request('/storefront/orders','POST',{...payload,delivery_fee:125});
  assert.equal(charged.status,201);
  assert.equal(charged.data.order.payable,525);
  const completed=await request('/orders/'+charged.data.order.id,'PATCH',{status:'completed'},true);
  assert.equal(completed.status,200);
  const free=await request('/storefront/orders','POST',{...bodyFor(viewed,3),init_data:payload.init_data,
    delivery_method:'metro',delivery_location:'Заельцовская',delivery_fee:0});
  assert.equal(free.status,201);
  assert.equal(free.data.order.payable,600);
  const {data:catalog}=await request('/storefront','GET');
  assert.deepEqual(catalog.delivery,{fee:125,addressFee:125,freeFrom:600});
  assert.deepEqual(catalog.products.filter(row=>row.category==='Для дома'&&[preferred,viewed].includes(row.id)).map(row=>row.id),[viewed,preferred]);
  assert.ok(catalog.popular_product_ids.indexOf(preferred)<catalog.popular_product_ids.indexOf(viewed));
  assert.equal((await request('/settings/delivery','PATCH',{fee:185,freeFrom:null},true)).status,200);
  const retry=await request('/storefront/orders','POST',{...payload,delivery_fee:125});
  assert.equal(retry.status,200);
  assert.equal(retry.data.order.delivery_fee,125);
});

test('administrator subscriptions receive only new orders and can retry, expire and sign out', async () => {
  const ecdh = createECDH('prime256v1');
  const keys = {p256dh:ecdh.generateKeys().toString('base64url'),auth:randomBytes(16).toString('base64url')};
  const subscription = {endpoint:'https://fcm.googleapis.com/retry',keys};
  assert.equal((await request('/order-push','GET')).status,401);
  assert.equal((await request('/order-push','POST',subscription)).status,401);
  const {data:config} = await request('/order-push','GET',undefined,true);
  assert.deepEqual(Object.keys(config),['publicKey']);
  assert.equal(config.publicKey.length,87);
  assert.equal((await request('/order-push','GET',undefined,true)).data.publicKey,config.publicKey);
  for (const endpoint of ['http://fcm.googleapis.com/retry','https://fcm.googleapis.com.example.org/retry','https://127.0.0.1/retry']) {
    assert.equal((await request('/order-push','POST',{...subscription,endpoint},true)).status,400);
  }
  const saved = await request('/order-push','POST',subscription,true);
  assert.equal(saved.status,200);
  assert.equal((await request('/order-push','POST',subscription,true)).status,200);
  assert.equal((await request('/order-push','POST',{...subscription,endpoint:'https://web.push.apple.com/expired'},true)).status,200);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM order_push_devices').get().n,2);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM order_push_deliveries').get().n,0);

  const orderBody = {...bodyFor(product(6)),init_data:signedUser(9021)};
  const created = await request('/storefront/orders','POST',orderBody);
  assert.equal(created.status,201);
  const {id:orderId} = created.data.order;
  assert.equal((await request('/storefront/orders','POST',orderBody)).status,200);
  await app.orderPush.flush();
  assert.deepEqual(pushAttempts.map(attempt=>attempt.path).sort(),['/expired','/retry']);
  assert.ok(pushAttempts.every(attempt=>attempt.payload.orderId===orderId));
  assert.deepEqual({...app.db.prepare('SELECT order_id, attempts FROM order_push_deliveries').get()},{order_id:orderId,attempts:1});
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM order_push_devices').get().n,1);
  app.db.prepare('UPDATE order_push_deliveries SET next_attempt_at=0 WHERE order_id=?').run(orderId);
  await app.orderPush.flush();
  assert.equal(pushAttempts.length,3);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM order_push_deliveries').get().n,0);

  const logout = await fetch(base+'/api/auth/logout',{method:'POST',headers:{
    Cookie:'session='+'a'.repeat(64)+'; '+saved.headers.get('set-cookie').split(';')[0], 'X-CSRF-Token':'csrf'
  }});
  assert.equal(logout.status,200);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM order_push_devices').get().n,0);
});
