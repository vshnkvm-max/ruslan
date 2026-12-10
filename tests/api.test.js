import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server.js';
import { hashPassword } from '../lib/auth.js';
import { insertTestFixtures } from './fixtures/store.js';
import { openDatabase } from '../lib/database.js';
import { DatabaseSync } from 'node:sqlite';

let app,base,cookie,csrf;
const temp=mkdtempSync(join(tmpdir(),'shop-test-'));
const dbPath=join(temp,'test.db');
const password='test-only-password-2026';
async function request(path,{method='GET',body,auth=true,headers={}}={}) {
  const res=await fetch(base+'/api'+path,{method,headers:{'Content-Type':'application/json',...(auth?{Cookie:cookie,'X-CSRF-Token':csrf}:{}),...headers},body:body===undefined?undefined:JSON.stringify(body)});
  return {res,data:await res.json()};
}
before(async()=>{
  app=createApp({dbPath});
  app.db.prepare('INSERT INTO admins (username,password) VALUES (?,?)').run('admin',hashPassword(password));
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  base=`http://127.0.0.1:${app.server.address().port}`;
});
after(async()=>{await new Promise(resolve=>app.server.close(resolve));rmSync(temp,{recursive:true,force:true});});

test('private API rejects unauthenticated requests',async()=>{
  const {res}=await request('/bootstrap',{auth:false});assert.equal(res.status,401);
});
test('invalid credentials are rejected; valid login issues a protected cookie',async()=>{
  assert.equal((await request('/auth/login',{method:'POST',auth:false,body:{username:'admin',password:'wrong'}})).res.status,401);
  const {res,data}=await request('/auth/login',{method:'POST',auth:false,body:{username:'admin',password}});
  assert.equal(res.status,200);assert.equal(data.username,'admin');assert.match(res.headers.get('set-cookie'),/HttpOnly; SameSite=Strict/);
  cookie=res.headers.get('set-cookie').split(';')[0];csrf=data.csrf;
  assert.equal((await request('/auth/me')).data.username,'admin');
});
test('new store starts empty, with blank information and disabled referrals',async()=>{
  const {res,data}=await request('/bootstrap');assert.equal(res.status,200);
  for(const key of ['products','customers','orders','reviews','transactions','referrals','banners']) assert.deepEqual(data[key],[],key);
  assert.deepEqual(data.shop,{name:'',headline:'',description:'',phone:'',address:'',hours:''});
  assert.deepEqual(data.referral,{enabled:false,bonus:100,percent:5,minPayout:0});
  assert.equal(data.admins,undefined);assert.equal(data.sessions,undefined);
  const storefront=(await request('/storefront',{auth:false})).data;
  assert.deepEqual(storefront.products,[]);assert.deepEqual(storefront.banners,[]);
});
test('empty store remains empty after restart and administrator access is preserved',async()=>{
  await new Promise(resolve=>app.server.close(resolve));
  app=createApp({dbPath});await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));base=`http://127.0.0.1:${app.server.address().port}`;
  const {res,data}=await request('/bootstrap');assert.equal(res.status,200);
  for(const key of ['products','customers','orders','reviews','transactions','referrals','banners']) assert.deepEqual(data[key],[],key);
  assert.equal((await request('/auth/me')).data.username,'admin');
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM admins').get().n,1);
});
test('explicit test-only fixtures prepare business scenarios',async()=>{
  insertTestFixtures(app.db);
  const {res,data}=await request('/bootstrap');assert.equal(res.status,200);
  assert.equal(data.products.length,12);assert.ok(data.orders.every(o=>o.items.length));
  assert.equal(data.customers.length,8);assert.equal(data.reviews.length,6);
});
test('writes require CSRF and reject requests from another origin',async()=>{
  const body={enabled:true,bonus:200,minPayout:1000};
  assert.equal((await request('/settings/referral',{method:'PATCH',body,headers:{'X-CSRF-Token':''}})).res.status,403);
  assert.equal((await request('/settings/referral',{method:'PATCH',body,headers:{Origin:'https://untrusted.example'}})).res.status,403);
});
test('product creation, validation, duplicate SKU, editing and public visibility',async()=>{
  const body={name:'Test product',sku:'TEST-001',category:'Для дома',price:2490,cost:1200,stock:0,active:true,image:'cup',description:'Test description'};
  assert.equal((await request('/products',{method:'POST',body:{...body,price:-1}})).res.status,400);
  assert.equal((await request('/products',{method:'POST',body:{...body,stock:1.5}})).res.status,400);
  assert.equal((await request('/products',{method:'POST',body:{...body,dimensions_cm:'100 мг'}})).res.status,400);
  const created=await request('/products',{method:'POST',body:{...body,dimensions_cm:'18 x 24.5 см'}});assert.equal(created.res.status,201);
  assert.equal((await request('/products',{method:'POST',body})).res.status,409);
  const id=created.data.id;
  assert.ok(!(await request('/storefront',{auth:false})).data.products.some(p=>p.id===id));
  app.db.prepare('UPDATE products SET stock=1 WHERE id=?').run(id);body.stock=1;
  let storefront=(await request('/storefront',{auth:false})).data;
  const product=storefront.products.find(p=>p.id===id);assert.equal(product.price,2490);assert.equal(product.cost,undefined);
  assert.equal(product.dimensions_cm,'18 × 24,5');
  for(const dimensions_cm of ['1 × 2 × 3 × 4','0 × 8','<img>']){
    const edit=await request(`/products/${id}`,{method:'PATCH',body:{...body,dimensions_cm}});
    assert.equal(edit.res.status,400);
  }
  assert.equal((await request(`/products/${id}`,{method:'PATCH',body:{...body,name:'Updated product',active:false}})).res.status,200);
  storefront=(await request('/storefront',{auth:false})).data;assert.ok(!storefront.products.some(p=>p.id===id));
  const saved=(await request('/bootstrap')).data.products.find(p=>p.id===id);assert.equal(saved.name,'Updated product');assert.equal(saved.stock,1);
  assert.equal(saved.dimensions_cm,'18 × 24,5');
  assert.equal((await request(`/products/${id}`,{method:'PATCH',body:{...body,dimensions_cm:''}})).res.status,200);
  assert.equal((await request('/storefront',{auth:false})).data.products.find(p=>p.id===id).dimensions_cm,'');
});
test('customer blocking changes status and preserves order history',async()=>{
  assert.equal((await request('/customers/1',{method:'PATCH',body:{banned:true}})).res.status,200);
  const c=(await request('/bootstrap')).data.customers.find(c=>c.id===1);assert.equal(c.banned,1);assert.ok(c.orders_count>0);
});
test('order completion adds revenue exactly once and reverting removes it',async()=>{
  const original=(await request('/bootstrap')).data;
  const order=original.orders.find(o=>o.status==='new');
  const income=data=>data.transactions.filter(t=>t.type==='income').reduce((s,t)=>s+t.amount,0);
  await request(`/orders/${order.id}`,{method:'PATCH',body:{status:'completed'}});
  assert.equal(income((await request('/bootstrap')).data),income(original)+order.total);
  await request(`/orders/${order.id}`,{method:'PATCH',body:{status:'completed'}});
  assert.equal(income((await request('/bootstrap')).data),income(original)+order.total);
  await request(`/orders/${order.id}`,{method:'PATCH',body:{status:'cancelled'}});
  assert.equal(income((await request('/bootstrap')).data),income(original));
  assert.equal((await request(`/orders/${order.id}`,{method:'PATCH',body:{status:'invalid'}})).res.status,400);
});
test('manual ledger entries validate the amount and persist',async()=>{
  const body={type:'expense',category:'Прочее',description:'Тестовая операция',amount:500};
  assert.equal((await request('/transactions',{method:'POST',body:{...body,amount:0}})).res.status,400);
  assert.equal((await request('/transactions',{method:'POST',body})).res.status,201);
  assert.ok((await request('/bootstrap')).data.transactions.some(t=>t.description===body.description&&t.amount===500));
});
test('review moderation and referral conditions persist',async()=>{
  await request('/reviews/1',{method:'PATCH',body:{status:'hidden'}});
  await request('/settings/referral',{method:'PATCH',body:{enabled:false,bonus:450,minPayout:1500}});
  const data=(await request('/bootstrap')).data;
  assert.equal(data.reviews.find(r=>r.id===1).status,'hidden');assert.deepEqual(data.referral,{enabled:false,bonus:450,percent:5,minPayout:1500});
});
test('store information and banners appear in public API without private data',async()=>{
  const shop={...(await request('/bootstrap')).data.shop,name:'Test Store',description:'Persisted description'};
  assert.equal((await request('/settings/shop',{method:'PATCH',body:shop})).res.status,200);
  const body={title:'Test banner',subtitle:'Test',color:'#abcdef',link:'/catalog',active:true};
  assert.equal((await request('/banners',{method:'POST',body:{...body,link:'javascript:alert(1)'}})).res.status,400);
  assert.equal((await request('/banners',{method:'POST',body:{...body,color:'bad-color'}})).res.status,400);
  const {data}=await request('/banners',{method:'POST',body});
  let publicData=(await request('/storefront',{auth:false})).data;
  assert.equal(publicData.shop.name,'Test Store');assert.ok(publicData.banners.some(b=>b.id===data.id));
  for(const field of ['customers','orders','transactions','referrals','admins'])assert.equal(publicData[field],undefined);
  await request(`/banners/${data.id}`,{method:'PATCH',body:{...body,active:false}});
  assert.ok(!(await request('/storefront',{auth:false})).data.banners.some(b=>b.id===data.id));
  await request(`/banners/${data.id}`,{method:'DELETE'});
  assert.equal((await request(`/banners/${data.id}`,{method:'DELETE'})).res.status,404);
});

test('banner images validate formats, survive older clients, and can be removed',async()=>{
 const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0a0AAAAASUVORK5CYII=';
 const banner={title:'Image banner',subtitle:'Accessible description',color:'#ffffff',link:'/miniapp',active:true};
 const created=await request('/banners',{method:'POST',body:{...banner,image}});
 assert.equal(created.res.status,201);
 const id=created.data.id;
 const saved=()=>app.db.prepare('SELECT image FROM banners WHERE id=?').get(id).image;
 const imageUrl=(await request('/storefront',{auth:false})).data.banners.find(b=>b.id===id).image;
 assert.match(imageUrl,/^\/api\/banner-images\/\d+\?v=[a-f0-9]{64}$/);
 const response=await fetch(base+imageUrl);assert.equal(response.status,200);assert.equal(response.headers.get('content-type'),'image/png');
 assert.deepEqual(Buffer.from(await response.arrayBuffer()),Buffer.from(image.split(',')[1],'base64'));
 assert.equal((await request(`/banners/${id}`,{method:'PATCH',body:{...banner,image:imageUrl}})).res.status,200);
 assert.equal(saved(),image);
 for(const invalid of ['data:image/svg+xml;base64,PHN2Zz4=','data:image/png;base64,YWJj','https://example.com/image.jpg','lamp','x'.repeat(700001)]) {
  assert.equal((await request(`/banners/${id}`,{method:'PATCH',body:{...banner,image:invalid}})).res.status,400);
  assert.equal(saved(),image);
 }
 assert.equal((await request(`/banners/${id}`,{method:'PATCH',body:{...banner,title:'Edited by older client'}})).res.status,200);
 assert.equal(saved(),image);
 assert.equal((await request(`/banners/${id}`,{method:'PATCH',body:{...banner,image:''}})).res.status,200);
 assert.equal(saved(),'');
 await request(`/banners/${id}`,{method:'DELETE'});
});

test('banner image migration preserves existing banners and persists across restarts',()=>{
 const path=join(temp,'legacy-banners.db');
 const old=new DatabaseSync(path);
 old.exec("CREATE TABLE banners (id INTEGER PRIMARY KEY, title TEXT NOT NULL, subtitle TEXT NOT NULL, color TEXT NOT NULL, link TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1); INSERT INTO banners VALUES (1,'Existing banner','Description','#ffffff','/miniapp',1)");
 old.close();
 const upgraded=openDatabase(path);
 assert.equal(upgraded.prepare('SELECT title,image FROM banners WHERE id=1').get().title,'Existing banner');
 assert.equal(upgraded.prepare('SELECT image FROM banners WHERE id=1').get().image,'');
 upgraded.prepare('UPDATE banners SET image=? WHERE id=1').run('retained-image');
 upgraded.close();
 const reopened=openDatabase(path);
 assert.equal(reopened.prepare('SELECT image FROM banners WHERE id=1').get().image,'retained-image');
 reopened.close();
});

test('product photos validate formats, persist, appear on storefront and can be removed',async()=>{
 const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0a0AAAAASUVORK5CYII=';
 const product={name:'Photo product',sku:'PHOTO-1',category:'Test',price:10,cost:5,stock:0,active:true,image,description:''};
 const created=await request('/products',{method:'POST',body:product});assert.equal(created.res.status,201);
 const productId=created.data.id;
 app.db.prepare('UPDATE products SET stock=1 WHERE id=?').run(productId);product.stock=1;
 const savedPhoto=(await request('/storefront',{auth:false})).data.products.find(p=>p.id===productId);
 assert.match(savedPhoto.image,/^\/api\/images\//);assert.deepEqual(savedPhoto.images,[savedPhoto.image]);
 const photoResponse=await fetch(base+savedPhoto.image);assert.equal(photoResponse.status,200);assert.equal(photoResponse.headers.get('content-type'),'image/png');
 assert.deepEqual(Buffer.from(await photoResponse.arrayBuffer()),Buffer.from(image.split(',')[1],'base64'));
 for(const invalid of ['data:image/svg+xml;base64,PHN2Zz4=', 'data:image/png;base64,YWJj', 'https://example.com/image.jpg','x'.repeat(700001)])assert.equal((await request(`/products/${productId}`,{method:'PATCH',body:{...product,image:invalid}})).res.status,400);
 assert.equal((await request(`/products/${productId}`,{method:'PATCH',body:{...product,image:''}})).res.status,200);
 assert.equal((await request('/bootstrap')).data.products.find(p=>p.id===productId).image,'');
});

test('gallery uploads, ordering, privacy and creation retries preserve one product',async()=>{
 const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0a0AAAAASUVORK5CYII=';
 assert.equal((await request('/images',{method:'POST',auth:false,body:{image}})).res.status,401);
 const first=(await request('/images',{method:'POST',body:{image}})).data.image;
 const second=(await request('/images',{method:'POST',body:{image}})).data.image;
 assert.equal((await fetch(base+first)).status,404);
 assert.equal((await fetch(base+first,{headers:{Cookie:cookie}})).status,200);
 const body={name:'Gallery product',category:'Gallery',price:500,cost:100,active:true,description:'',images:[first,second],request_key:'gallery-create'};
 assert.equal((await request('/products',{method:'POST',body:{...body,stock:1}})).res.status,400);
 const created=await request('/products',{method:'POST',body});assert.equal(created.res.status,201);
 const id=created.data.id;
 assert.equal((await request('/products',{method:'POST',body})).data.id,id);
 assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM products WHERE create_key=?').get('gallery-create').n,1);
 let product=(await request('/bootstrap')).data.products.find(p=>p.id===id);
 assert.equal(product.stock,0);assert.equal(product.sort_order,100);assert.deepEqual(product.images,[first,second]);
 assert.ok(!JSON.stringify(product).includes('base64'));
 app.db.prepare('UPDATE products SET stock=1 WHERE id=?').run(id);
 const publicImage=await fetch(base+first);assert.equal(publicImage.status,200);
 assert.equal((await fetch(base+first,{headers:{'If-None-Match':publicImage.headers.get('etag')}})).status,304);
 const other=await request('/products',{method:'POST',body:{...body,request_key:'other-gallery',images:[]}});
 assert.equal((await request(`/products/${other.data.id}`,{method:'PATCH',body:{...body,images:[first]}})).res.status,400);
 assert.equal((await request(`/products/${id}`,{method:'PATCH',body:{...body,images:[second,first]}})).res.status,200);
 product=(await request('/bootstrap')).data.products.find(p=>p.id===id);assert.equal(product.image,second);assert.deepEqual(product.images,[second,first]);
 assert.equal((await request(`/products/${id}`,{method:'PATCH',body:{...body,images:[second]}})).res.status,200);
 assert.equal((await fetch(base+first)).status,404);
 assert.equal((await request(`/products/${id}`,{method:'PATCH',body:{...body,active:false,images:[second]}})).res.status,200);
 assert.equal((await fetch(base+second)).status,404);
 assert.equal((await fetch(base+second,{headers:{Cookie:cookie}})).status,200);
 await request(`/products/${id}`,{method:'DELETE'});await request(`/products/${other.data.id}`,{method:'DELETE'});
});

test('legacy inline product photographs migrate without changing stock or sorting',async()=>{
 const path=join(temp,'legacy-photo.db'),db=openDatabase(path);
 const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0a0AAAAASUVORK5CYII=';
 const id=Number(db.prepare('INSERT INTO products (name,sku,category,price,cost,stock,image,sort_order) VALUES (?,?,?,?,?,?,?,?)').run('Old photo','OLD-PHOTO','Old',100,20,7,image,17).lastInsertRowid);
 db.close();
 const migrated=createApp({dbPath:path});await new Promise(resolve=>migrated.server.listen(0,'127.0.0.1',resolve));
 const address=`http://127.0.0.1:${migrated.server.address().port}`;
 let url;
 try {
  const data=await(await fetch(address+'/api/storefront')).json(),product=data.products.find(p=>p.id===id);
  assert.equal(product.stock,7);assert.equal(migrated.db.prepare('SELECT sort_order FROM products WHERE id=?').get(id).sort_order,17);
  url=product.image;assert.match(url,/^\/api\/images\//);
  assert.deepEqual(Buffer.from(await(await fetch(address+url)).arrayBuffer()),Buffer.from(image.split(',')[1],'base64'));
 } finally {await new Promise(resolve=>migrated.server.close(resolve));}
 const reopened=createApp({dbPath:path});
 assert.equal(reopened.db.prepare('SELECT COUNT(*) AS n FROM product_images WHERE product_id=?').get(id).n,1);
 assert.equal(reopened.db.prepare('SELECT image FROM products WHERE id=?').get(id).image,url);
 reopened.db.close();
});

test('category deletion leaves products and order history intact without recreating the category',async()=>{
 const name='Disposable category';await request('/categories',{method:'POST',body:{name}});
 const created=await request('/products',{method:'POST',body:{name:'Uncategorized after deletion',category:name,price:100,cost:0,active:true,image:'',description:''}});
 assert.equal(created.res.status,201);
 assert.equal((await request('/categories',{method:'DELETE',body:{name}})).res.status,200);
 let data=(await request('/bootstrap')).data;
 assert.ok(!data.categories.includes(name));assert.equal(data.products.find(p=>p.id===created.data.id).category,'');
 assert.ok(!(await request('/storefront',{auth:false})).data.categories.includes(name));
 assert.equal((await request('/categories',{method:'DELETE',body:{name}})).res.status,404);
 const orderItems=app.db.prepare('SELECT COUNT(*) AS n FROM order_items').get().n;
 await request(`/products/${created.data.id}`,{method:'DELETE'});
 assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM order_items').get().n,orderItems);
 data=(await request('/bootstrap')).data;assert.ok(!data.products.some(p=>p.id===created.data.id));
});

test('category ordering persists, validates the full list and controls storefront order',async()=>{
 for(const name of ['Sort category A','Sort category B'])await request('/categories',{method:'POST',body:{name}});
 const names=[...(await request('/bootstrap')).data.categories].reverse();
 assert.equal((await request('/categories/order',{method:'PATCH',body:{names},auth:false})).res.status,401);
 assert.equal((await request('/categories/order',{method:'PATCH',body:{names}})).res.status,200);
 assert.deepEqual((await request('/bootstrap')).data.categories,names);
 assert.deepEqual((await request('/storefront',{auth:false})).data.categories,names);
 assert.equal((await request('/categories/order',{method:'PATCH',body:{names:[...names,names[0]]}})).res.status,409);
 assert.equal((await request('/categories/order',{method:'PATCH',body:{names:names.slice(1)}})).res.status,409);
 for(const name of ['Sort category A','Sort category B'])await request('/categories',{method:'DELETE',body:{name}});
});
test('product edits preserve stock and reject direct stock changes',async()=>{
 const body={name:'Purchase-only stock',category:'',price:10,cost:0,active:true,description:''};
 const created=await request('/products',{method:'POST',body}),id=created.data.id;
 app.db.prepare('UPDATE products SET stock=7 WHERE id=?').run(id);
 assert.equal((await request(`/products/${id}`,{method:'PATCH',body:{...body,name:'Edited without stock'}})).res.status,200);
 assert.equal(app.db.prepare('SELECT stock FROM products WHERE id=?').get(id).stock,7);
 assert.equal((await request(`/products/${id}`,{method:'PATCH',body:{active:false}})).res.status,200);
 assert.equal(app.db.prepare('SELECT stock FROM products WHERE id=?').get(id).stock,7);
 assert.equal((await request(`/products/${id}`,{method:'PATCH',body:{...body,stock:4}})).res.status,400);
 assert.equal(app.db.prepare('SELECT stock FROM products WHERE id=?').get(id).stock,7);
 await request(`/products/${id}`,{method:'DELETE'});
});
test('promotion descriptions persist and older clients preserve descriptions and legacy links',async()=>{
 const body={title:'Promotion detail',subtitle:'Summary',description:'Full terms\nSecond paragraph',link:'https://example.com/old',color:'#ff0000',active:true};
 const created=await request('/banners',{method:'POST',body}),id=created.data.id;
 assert.equal(created.res.status,201);
 assert.equal((await request('/storefront',{auth:false})).data.banners.find(row=>row.id===id).description,body.description);
 const {description,link,...old}=body;
 assert.equal((await request(`/banners/${id}`,{method:'PATCH',body:{...old,title:'Updated title'}})).res.status,200);
 const saved=app.db.prepare('SELECT * FROM banners WHERE id=?').get(id);assert.equal(saved.description,description);assert.equal(saved.link,link);
 assert.equal((await request(`/banners/${id}`,{method:'PATCH',body:{...body,description:'x'.repeat(10001)}})).res.status,400);
 await request(`/banners/${id}`,{method:'DELETE'});
});

test('customer CRUD preserves order history and validates contact fields',async()=>{
 const customer={name:'Новый клиент',username:'test-client',phone:'+7 999 123-45-67',email:'client@example.com',city:'Москва',status:'pending'};
 assert.equal((await request('/customers',{method:'POST',body:{...customer,email:'bad'}})).res.status,400);
 const created=await request('/customers',{method:'POST',body:customer});assert.equal(created.res.status,201);
 const id=created.data.id;let saved=(await request('/bootstrap')).data.customers.find(c=>c.id===id);
 assert.equal(saved.order_total,0);assert.equal(saved.phone,customer.phone);assert.equal(saved.status,'pending');assert.equal(saved.last_order,null);
 const {email:omitted,city:omittedCity,...withoutHiddenFields}=customer;assert.equal((await request(`/customers/${id}`,{method:'PATCH',body:withoutHiddenFields})).res.status,200);
 const preserved=(await request('/bootstrap')).data.customers.find(c=>c.id===id);assert.equal(preserved.email,customer.email);assert.equal(preserved.city,customer.city);
 assert.equal((await request(`/customers/${id}`,{method:'PATCH',body:{...customer,name:'Изменён',status:'banned'}})).res.status,200);
 saved=(await request('/bootstrap')).data.customers.find(c=>c.id===id);assert.equal(saved.banned,1);
 const linked=(await request('/bootstrap')).data.customers.find(c=>c.orders_count>0);
 const count=app.db.prepare('SELECT COUNT(*) AS n FROM orders WHERE customer_id=?').get(linked.id).n;
 assert.ok(linked.last_order);assert.equal((await request(`/customers/${linked.id}`,{method:'DELETE'})).res.status,200);
 assert.ok(!(await request('/bootstrap')).data.customers.some(c=>c.id===linked.id));
 assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM orders WHERE customer_id=?').get(linked.id).n,count);
 assert.equal((await request(`/customers/${id}`,{method:'DELETE'})).res.status,200);
});
test('product categories, sorting, review aggregates and deletion retain history',async()=>{
 assert.equal((await request('/categories',{method:'POST',body:{name:'Новая категория'}})).res.status,201);
 assert.ok((await request('/bootstrap')).data.categories.includes('Новая категория'));
 const p=(await request('/bootstrap')).data.products.find(p=>p.review_count>0);assert.ok(p);assert.ok(p.rating>=1&&p.rating<=5);
 assert.equal((await request(`/products/${p.id}`,{method:'PATCH',body:{sort_order:-1}})).res.status,400);
 assert.equal((await request(`/products/${p.id}`,{method:'PATCH',body:{sort_order:5}})).res.status,200);
 assert.equal((await request('/bootstrap')).data.products.find(row=>row.id===p.id).sort_order,5);
 const count=app.db.prepare('SELECT COUNT(*) AS n FROM reviews WHERE product_id=?').get(p.id).n;
 assert.equal((await request(`/products/${p.id}`,{method:'DELETE'})).res.status,200);
 assert.ok(!(await request('/storefront',{auth:false})).data.products.some(row=>row.id===p.id));
 assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM reviews WHERE product_id=?').get(p.id).n,count);
});
test('products can be created and edited without a SKU',async()=>{
 const product={name:'Без артикула',category:'Тест',price:100,cost:50,stock:0,active:true,image:'',description:''};
 const first=await request('/products',{method:'POST',body:product}),second=await request('/products',{method:'POST',body:product});
 assert.equal(first.res.status,201);assert.equal(second.res.status,201);
 const before=(await request('/bootstrap')).data.products.find(p=>p.id===first.data.id);
 assert.ok(before.sku);assert.equal((await request(`/products/${first.data.id}`,{method:'PATCH',body:{...product,name:'Обновлён'}})).res.status,200);
 const after=(await request('/bootstrap')).data.products.find(p=>p.id===first.data.id);
 assert.equal(after.sku,before.sku);assert.equal(after.name,'Обновлён');
});
test('archiving and restoring a product preserves its ID and reviews',async()=>{
 const p=(await request('/bootstrap')).data.products.find(p=>p.review_count>0&&p.active);assert.ok(p);
 const reviews=app.db.prepare('SELECT * FROM reviews WHERE product_id=? ORDER BY id').all(p.id);
 assert.equal((await request(`/products/${p.id}`,{method:'PATCH',body:{...p,active:false}})).res.status,200);
 assert.ok(!(await request('/storefront',{auth:false})).data.products.some(row=>row.id===p.id));
 const archived=(await request('/bootstrap')).data.products.find(row=>row.id===p.id);assert.equal(archived.active,0);
 assert.equal((await request(`/products/${p.id}`,{method:'PATCH',body:{...archived,active:true}})).res.status,200);
 const restored=(await request('/bootstrap')).data.products.find(row=>row.id===p.id);
 assert.equal(restored.review_count,p.review_count);assert.equal(restored.rating,p.rating);
 assert.deepEqual(app.db.prepare('SELECT * FROM reviews WHERE product_id=? ORDER BY id').all(p.id),reviews);
 assert.ok((await request('/storefront',{auth:false})).data.products.some(row=>row.id===p.id));
});
test('storefront views count only explicit openings and persist across database reopen',async()=>{
  const product=app.db.prepare("INSERT INTO products (name,sku,category,price,cost,stock,image) VALUES ('Viewed product','VIEW-TEST','Test',100,50,2,'') RETURNING id").get();
  const count=()=>app.db.prepare('SELECT views FROM products WHERE id=?').get(product.id).views;
  assert.equal(count(),0);
  await request('/storefront',{auth:false});
  await request('/bootstrap');
  assert.equal(count(),0);
  for(let i=0;i<3;i++) assert.equal((await request(`/storefront/products/${product.id}/view`,{method:'POST',auth:false})).res.status,200);
  assert.equal(count(),3);
  assert.equal((await request('/bootstrap')).data.products.find(p=>p.id===product.id).views,3);
  app.db.prepare('UPDATE products SET active=0 WHERE id=?').run(product.id);
  assert.equal((await request(`/storefront/products/${product.id}/view`,{method:'POST',auth:false})).res.status,404);
  app.db.prepare('UPDATE products SET active=1,deleted=1 WHERE id=?').run(product.id);
  assert.equal((await request(`/storefront/products/${product.id}/view`,{method:'POST',auth:false})).res.status,404);
  assert.equal((await request('/storefront/products/999999/view',{method:'POST',auth:false})).res.status,404);
  assert.equal(count(),3);
  const {openDatabase}=await import('../lib/database.js');
  const reopened=openDatabase(dbPath);
  try {assert.equal(reopened.prepare('SELECT views FROM products WHERE id=?').get(product.id).views,3);} finally {reopened.close();}
});

test('purchase documents validate lines, preserve drafts and post stock and payment exactly once',async()=>{
  const id=Number(app.db.prepare("INSERT INTO products (name,sku,category,price,cost,stock,image) VALUES ('Purchase item','BUY-TEST','Test',500,100,2,'')").run().lastInsertRowid);
  const payload={supplier:'Поставщик',comment:'Проверка',posted:false,paid:100,request_key:'test-purchase',items:[{product_id:id,quantity:3,cost:120}]};
  const product=()=>app.db.prepare('SELECT stock,cost FROM products WHERE id=?').get(id);
  for(const invalid of [{items:[]},{items:[{product_id:id,quantity:0,cost:120}]},{items:[...payload.items,...payload.items]},{paid:361},{items:[{product_id:999999,quantity:1,cost:10}]},{items:[{product_id:id,quantity:3,cost:1.5}]}]){
    assert.equal((await request('/purchases',{method:'POST',body:{...payload,...invalid}})).res.status,400);
    assert.equal(product().stock,2);
  }
  const created=await request('/purchases',{method:'POST',body:payload});assert.equal(created.res.status,201);const purchaseId=created.data.id;
  assert.equal(product().stock,2);assert.equal(product().cost,100);
  const draft=(await request('/bootstrap')).data.purchases.find(p=>p.id===purchaseId);assert.equal(draft.total,360);assert.equal(draft.comment,'Проверка');assert.equal(draft.items[0].name,'Purchase item');
  assert.equal(draft.store,'');
  app.db.prepare('UPDATE purchases SET store=? WHERE id=?').run('Старое значение магазина',purchaseId);
  assert.equal(app.db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE description LIKE ?").get(`Закупка #${purchaseId} · %`).n,0);
  const posted=await request(`/purchases/${purchaseId}`,{method:'PATCH',body:{...payload,posted:true}});assert.equal(posted.res.status,200);
  assert.equal(app.db.prepare('SELECT store FROM purchases WHERE id=?').get(purchaseId).store,'Старое значение магазина');
  assert.equal(product().stock,5);assert.equal(product().cost,120);
  assert.equal((await request(`/purchases/${purchaseId}`,{method:'PATCH',body:{...payload,posted:true}})).res.status,200);
  assert.equal((await request('/purchases',{method:'POST',body:{...payload,posted:true}})).data.id,purchaseId);
  assert.equal(product().stock,5);
  const payments=app.db.prepare("SELECT * FROM transactions WHERE description LIKE ?").all(`Закупка #${purchaseId} · %`);assert.equal(payments.length,1);assert.equal(payments[0].amount,100);assert.equal(payments[0].type,'expense');
  const {openDatabase}=await import('../lib/database.js');const reopened=openDatabase(dbPath);
  try {assert.equal(JSON.parse(reopened.prepare('SELECT items FROM purchases WHERE id=?').get(purchaseId).items)[0].quantity,3);} finally {reopened.close();}
  app.db.prepare('UPDATE products SET active=0 WHERE id=?').run(id);
  assert.equal((await request('/purchases',{method:'POST',body:{...payload,request_key:'archived-purchase'}})).res.status,400);
  assert.equal((await request('/purchases',{method:'POST',auth:false,body:payload})).res.status,401);
  assert.equal((await request('/purchases',{method:'POST',body:payload,headers:{'X-CSRF-Token':''}})).res.status,403);
});

test('referral rewards combine an editable fixed amount and percentage without changing settings on invalid input',async()=>{
 const configured={enabled:true,bonus:100,percent:5,minPayout:500};
 assert.equal((await request('/settings/referral',{method:'PATCH',body:configured})).res.status,200);
 assert.deepEqual((await request('/storefront',{auth:false})).data.referral,configured);
 const updated={...configured,bonus:200,percent:7.25};await request('/settings/referral',{method:'PATCH',body:updated});
 for(const percent of [-1,100.01,1.001,'5',null]){
  assert.equal((await request('/settings/referral',{method:'PATCH',body:{...updated,percent}})).res.status,400);
  assert.deepEqual((await request('/bootstrap')).data.referral,updated);
 }
 assert.equal((await request('/settings/referral',{method:'PATCH',body:{enabled:false,bonus:250,minPayout:800}})).res.status,200);
 assert.deepEqual((await request('/bootstrap')).data.referral,{enabled:false,bonus:250,percent:7.25,minPayout:800});
 assert.equal((await request('/settings/referral',{method:'PATCH',body:{enabled:true,bonus:150,percent:8}})).res.status,200);assert.deepEqual((await request('/bootstrap')).data.referral,{enabled:true,bonus:150,percent:8,minPayout:800});
 const zero={enabled:true,bonus:0,percent:0,minPayout:0};assert.equal((await request('/settings/referral',{method:'PATCH',body:zero})).res.status,200);assert.deepEqual((await request('/bootstrap')).data.referral,zero);
});
test('password change invalidates other sessions and logout revokes current session',async()=>{
  const other=await request('/auth/login',{method:'POST',auth:false,body:{username:'admin',password}});
  const otherCookie=other.res.headers.get('set-cookie').split(';')[0];
  assert.equal((await request('/auth/password',{method:'POST',body:{current:'wrong',password:'new-password-123456'}})).res.status,400);
  assert.equal((await request('/auth/password',{method:'POST',body:{current:password,password:'short'}})).res.status,400);
  assert.equal((await request('/auth/password',{method:'POST',body:{current:password,password:'new-password-123456'}})).res.status,200);
  assert.equal((await request('/auth/me',{headers:{Cookie:otherCookie}})).res.status,401);
  assert.equal((await request('/auth/logout',{method:'POST',body:{}})).res.status,200);
  assert.equal((await request('/auth/me')).res.status,401);
});
test('SQLite data survives server restart without reseeding',async()=>{
  const before=app.db.prepare('SELECT * FROM products ORDER BY id').all();
  await new Promise(resolve=>app.server.close(resolve));
  app=createApp({dbPath});await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));base=`http://127.0.0.1:${app.server.address().port}`;
  const data=(await request('/storefront',{auth:false})).data;
  assert.equal(data.shop.name,'Test Store');assert.ok(app.db.prepare("SELECT value FROM settings WHERE key='categories'").get().value.includes('Новая категория'));
  assert.deepEqual(app.db.prepare('SELECT * FROM products ORDER BY id').all(),before);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM admins').get().n,1);
});
test('login rate limiting activates after repeated failures',async()=>{
  for(let i=0;i<10;i++)assert.equal((await request('/auth/login',{method:'POST',auth:false,body:{username:'unknown',password:'invalid'}})).res.status,401);
  assert.equal((await request('/auth/login',{method:'POST',auth:false,body:{username:'unknown',password:'invalid'}})).res.status,429);
});

test('referral migration applies new defaults once and preserves configured rates and activation',()=>{
 const cases=[
  [{enabled:false,bonus:0,minPayout:0},{enabled:false,bonus:100,percent:5,minPayout:0}],
  [{enabled:true,bonus:350,minPayout:500},{enabled:true,bonus:350,percent:5,minPayout:500}],
  [{enabled:true,bonus:0,minPayout:500},{enabled:true,bonus:0,percent:5,minPayout:500}],
  [{enabled:true,bonus:0,percent:0,minPayout:0},{enabled:true,bonus:0,percent:0,minPayout:0}]
 ];
 for(const [i,[before,expected]] of cases.entries()){
  const path=join(temp,'referral-migration-'+i+'.db'),legacy=new DatabaseSync(path);legacy.exec('CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL)');legacy.prepare('INSERT INTO settings VALUES (?,?)').run('referral',JSON.stringify(before));legacy.close();
  const migrated=openDatabase(path);assert.deepEqual(JSON.parse(migrated.prepare('SELECT value FROM settings WHERE key=?').get('referral').value),expected);migrated.close();
  const reopened=openDatabase(path);assert.deepEqual(JSON.parse(reopened.prepare('SELECT value FROM settings WHERE key=?').get('referral').value),expected);reopened.close();
 }
});
