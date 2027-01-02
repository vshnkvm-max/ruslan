import { createServer } from 'node:http';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from './lib/database.js';
import { token, digest, verifyPasswordAsync, hashPassword, hashPasswordAsync } from './lib/auth.js';
import { createProductImages, legacyImages } from './lib/product-images.js';
import { createStaticAssets } from './lib/static-assets.js';
import { loadOrderHistory } from './lib/order-history.js';
import { sendJson } from './lib/http-response.js';
import { createInventoryDocuments } from './lib/inventory-documents.js';
import { flavorKey, flavorName, readProductFlavors, serializeProductFlavors, validateFlavorPrice, writeProductFlavors } from './lib/product-flavors.js';
import { recordProductView } from './lib/product-views.js';
import { createStorefrontOrders, orderBalanceSpendStep, orderMetroLines } from './lib/storefront-orders.js';
import { createStorefrontReferrals } from './lib/storefront-referrals.js';
import { createOrderNotifier } from './lib/order-notifications.js';
import { createOrderPush } from './lib/order-push.js';
import { createStorefrontBot } from './lib/storefront-bot.js';
import { checkoutSettings, messageSettings } from './lib/storefront-settings.js';
import { verifiedTelegramUser } from './lib/telegram-auth.js';
import { loadStorefrontProfile, loadStorefrontBalance } from './lib/storefront-profile.js';
import { createStorefrontReviews } from './lib/storefront-reviews.js';
import { createReviewMedia } from './lib/review-media.js';
import { createCustomerBalances } from './lib/customer-balances.js';
import { importTelegramCustomers } from './lib/customer-import.js';
import { createCustomerHistory } from './lib/customer-history.js';
import { createAdminMiniapp } from './lib/admin-miniapp.js';

const root = dirname(fileURLToPath(import.meta.url));
const sessionDuration = 12 * 60 * 60 * 1000;
const miniappSessionDuration = 30 * 24 * 60 * 60 * 1000;
const dummyPassword = hashPassword(token());
class HttpError extends Error { constructor(status,message) { super(message); this.status=status; } }
const fail = (status,message) => { throw new HttpError(status,message); };
const str = (v,name,max=200,required=true) => {
  if(typeof v!=='string' || v.length>max || (required&&!v.trim())) fail(400,`Проверьте поле «${name}».`);
  return v.trim();
};
const num = (v,name,max=100000000) => {
  if(!Number.isSafeInteger(v)||v<0||v>max) fail(400,`Проверьте поле «${name}».`);
  return v;
};
const bool = v => { if(typeof v!=='boolean') fail(400,'Ожидается логическое значение.'); return Number(v); };
const referralPercent = value => {if(typeof value!=='number'||!Number.isFinite(value)||value<0||value>100||Math.abs(value*100-Math.round(value*100))>0.000001)fail(400,'Процент должен быть от 0 до 100, не более двух знаков после запятой.');return value;};
const passwordValue = v => { if(typeof v!=='string'||!v.length||v.length>1024) fail(400,'Проверьте поле «Пароль».'); return v; };
const choice = (v,options) => { if(!options.includes(v)) fail(400,'Недопустимое значение.'); return v; };
const safeLink = v => {
  v=str(v,'Ссылка',500,false);
  if(v && !(/^\/(?!\/)/.test(v)||/^https:\/\/[^\s]+$/i.test(v))) fail(400,'Укажите относительную ссылку или адрес HTTPS.');
  return v;
};
const imageKeys = legacyImages;
const telegramUsernamePattern = /^[A-Za-z0-9_]{1,32}$/;

function imageValue(value, allowLegacy=false) {
 if(value===''||(allowLegacy&&imageKeys.includes(value)))return value;
 if(typeof value!=='string'||value.length>700000)fail(400,'Фото слишком большое.');
 const match=/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
 if(!match)fail(400,'Используйте фото JPG, PNG или WebP.');
 const bytes=Buffer.from(match[2],'base64');
 const valid=match[1]==='jpeg'?bytes[0]===255&&bytes[1]===216&&bytes[2]===255:match[1]==='png'?bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP';
 if(!valid||bytes.toString('base64')!==match[2])fail(400,'Некорректный файл изображения.');
 return value;
}

export function createApp({dbPath=process.env.DB_PATH || resolve(root,'.data/shop.db'), secureCookie=process.env.COOKIE_SECURE==='true',botToken=process.env.BOT_TOKEN||'',profileBotToken=process.env.PROFILE_BOT_TOKEN||'',orderBotToken=process.env.ORDER_BOT_TOKEN||'',orderChatId=process.env.ORDER_CHAT_ID||'',orderManagerUsernames=process.env.ORDER_MANAGER_USERNAMES||'',telegramFetch=fetch,pushSend}={}) {
  botToken=botToken.trim();
  profileBotToken=profileBotToken.trim();
  orderBotToken=orderBotToken.trim();
  const profileToken=botToken||profileBotToken;
  const db=openDatabase(dbPath);
  const productImages=createProductImages(db,imageValue,fail);
  const documents=createInventoryDocuments(db,{fail,str,num,bool,token});
  const serveStatic=createStaticAssets(root);
  const getSettings=key => JSON.parse(db.prepare('SELECT value FROM settings WHERE key=?').get(key).value);
  const referrals=createStorefrontReferrals(db,{botToken,fail,settings:()=>getSettings('referral'),botUsername:()=>getSettings('shop').botUsername||'gas_shop_vape_bot'});
  const orderPush=createOrderPush(db,{fail,send:pushSend});
  const storefrontBot=createStorefrontBot(db,{
    token:botToken,settings:()=>getSettings('texts'),shop:()=>getSettings('shop'),fetchImpl:telegramFetch,fail,validateImage:imageValue,
    canPoll:()=>botToken.split(':')[0]!==orderBotToken.split(':')[0] || !notifier.registrationEnabled
  });
  const storefrontOrders=createStorefrontOrders(db,{botToken,fail,referrals,enqueuePush:orderPush.enqueue,
    enqueueBuyer:storefrontBot.enqueueOrder,getPayment:()=>getSettings('payment'),getLoyalty:()=>getSettings('loyalty'),getDelivery:()=>getSettings('delivery')});
  const customerHistory=createCustomerHistory(db,{botToken:profileToken,fail,orders:botToken?storefrontOrders:null});
  const customerBalances=createCustomerBalances(db,{fail,num,str});
  const reviewMedia=createReviewMedia(db,{directory:resolve(dirname(dbPath),'review-media'),botToken:profileToken,fail});
  const storefrontReviews=createStorefrontReviews(db,{botToken,fail,serialize:rows=>reviewMedia.serialize(rows,{publicView:true})});
  const notifier=createOrderNotifier(db,{token:orderBotToken,chatId:orderChatId,usernames:orderManagerUsernames,
    getManagerChatId:()=>getSettings('shop').managerTelegramId,fetchImpl:telegramFetch,
    onManagerChat(chat,username){
      if(!telegramUsernamePattern.test(username||''))return;
      const shop=getSettings('shop');
      if(shop.managerTelegramId!==chat||shop.managerTelegramUsername)return;
      shop.managerTelegramUsername=username;
      db.prepare("UPDATE settings SET value=? WHERE key='shop'").run(JSON.stringify(shop));
    }});
  function createProduct(b) {
    const key=b.request_key===undefined?null:str(b.request_key,'Ключ товара',80);
    const existing=key?db.prepare('SELECT id,deleted FROM products WHERE create_key=?').get(key):null;
    if(existing){if(existing.deleted)fail(409,'Этот товар уже удалён. Откройте новую форму.');return {id:existing.id,repeated:true};}
    b.stock??=0;
    if(num(b.stock,'Остаток',1000000)!==0)fail(400,'Новый товар создаётся без остатков. Добавьте поступление через закупку.');
    b.sku??=token().slice(0,32);
    const flavors=JSON.stringify(validateFlavors(b.flavors??[]));
    const p=validateProduct(b),sort=num(b.sort_order??100,'Сортировка',1000000),fit=choice(b.image_fit??'auto',['auto','contain','cover']);
    db.exec('BEGIN IMMEDIATE');
    try {
      const r=db.prepare('INSERT INTO products (name,sku,category,price,cost,stock,active,image,description,short_description,card_badge,cashback_points,sort_order,create_key,image_fit,flavors) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(...p,sort,key,fit,flavors);
      const id=Number(r.lastInsertRowid);
      productImages.replace(id,b);
      db.exec('COMMIT');return {id};
    } catch(error){db.exec('ROLLBACK');throw error;}
  }
  const adminMiniapp=createAdminMiniapp(db,{fail,str,num,documents,storefrontOrders,createProduct});
  const adminMiniappEndpoints={
    report:[adminMiniapp.read,24000],orders:[adminMiniapp.orders,24000],
    document:[adminMiniapp.getDocument,24000],action:[adminMiniapp.action,1024*1024]
  };
  const attempts=new Map();
  let activePasswordWork=0;
  async function passwordWork(work) {
    if(activePasswordWork>=2)fail(429,'Сервер обрабатывает вход. Повторите через несколько секунд.');
    activePasswordWork++;
    try {return await work();}finally {activePasswordWork--;}
  }
  const findSession=key=>db.prepare('SELECT s.*,a.username FROM sessions s JOIN admins a ON a.id=s.admin_id WHERE s.token=? AND s.expires>?').get(key,Date.now());
  const getSession=req=>{
    const cookie=req.headers.cookie?.match(/(?:^|;\s*)session=([a-f0-9]{64})(?:;|$)/)?.[1];
    return cookie?findSession(digest(cookie)):null;
  };
  // Mini App sessions also work in Telegram Web's cross-site frame and stay separate from web cookies.
  const miniappSessionKey=sessionToken=>digest('admin-miniapp-v2:'+sessionToken);
  const adminBotId = orderBotToken.split(':')[0];
  const managerSessionKey=(sessionToken,shop)=>digest(`admin-miniapp-manager:${adminBotId}:${shop.managerTelegramId}:${shop.managerSessionVersion}:${sessionToken}`);
  const getMiniappSession=req=>{
    const bearer=/^Bearer ([a-f0-9]{64})$/i.exec(req.headers.authorization??'')?.[1];
    if(!bearer)return null;
    const passwordSession=findSession(miniappSessionKey(bearer));
    if(passwordSession)return passwordSession;
    const shop=getSettings('shop');
    if(!adminBotId||!shop.managerTelegramId||!shop.managerSessionVersion)return null;
    const current=findSession(managerSessionKey(bearer,shop));
    return current&&current.admin_id===shop.managerAdminId?{...current,manager:true}:null;
  };
  const getAdminSession=req=>req.headers.authorization===undefined?getSession(req):getMiniappSession(req);
  const managerIdOf=shop=>String(shop.managerTelegramId??'');
  function telegramAdminUser(initData) {
    if(!orderBotToken)fail(503,'Вход через Telegram требует подключения админ-бота (ORDER_BOT_TOKEN).');
    const user=verifiedTelegramUser(initData,orderBotToken,600);
    if(!user)fail(403,'Откройте админку из меню админ-бота заново.');
    return user;
  }
  function managerAdmin(shop) {
    if(shop.managerAdminId)return db.prepare('SELECT id,username FROM admins WHERE id=?').get(shop.managerAdminId);
    const legacy=db.prepare(`SELECT a.id,a.username FROM admin_telegram_links l JOIN admins a ON a.id=l.admin_id
      WHERE l.bot_id=? AND l.telegram_id=?`).get(adminBotId,managerIdOf(shop));
    if(legacy)return legacy;
    const admins=db.prepare('SELECT id,username FROM admins LIMIT 2').all();
    return admins.length===1?admins[0]:null;
  }
  function createAdminSession(req,res,admin,miniapp,managerShop) {
    const now=Date.now(),sessionToken=token(),csrf=token();
    const key=managerShop?managerSessionKey(sessionToken,managerShop):miniapp?miniappSessionKey(sessionToken):digest(sessionToken);
    db.prepare('DELETE FROM sessions WHERE expires<?').run(now);
    db.prepare('INSERT INTO sessions VALUES (?,?,?,?)').run(key,admin.id,csrf,now+(miniapp?miniappSessionDuration:sessionDuration));
    const details={username:admin.username,csrf};
    if(miniapp)return sendJson(req,res,200,{...details,session:sessionToken});
    return sendJson(req,res,200,details,{'Set-Cookie':`session=${sessionToken}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200${secureCookie?'; Secure':''}`});
  }
  async function checkAdminPassword(req,admin,password,status=401) {
    const key=req.socket.remoteAddress,now=Date.now();
    for(const [ip,entry] of attempts)if(now-entry.started>900000)attempts.delete(ip);
    const attempt=attempts.get(key)||{count:0,started:now};
    if(attempt.count>=10)fail(429,'Слишком много попыток. Повторите через 15 минут.');
    const valid=await passwordWork(()=>{
      attempt.count++;attempts.set(key,attempt);
      return verifyPasswordAsync(password,admin?.password||dummyPassword);
    });
    if(!admin||!valid)fail(status,'Неверный логин или пароль.');
    if(db.prepare('SELECT password FROM admins WHERE id=?').get(admin.id)?.password!==admin.password)fail(401,'Пароль изменён. Войдите заново.');
    attempts.delete(key);
  }
  const saveSettings=(key,value)=> db.prepare('UPDATE settings SET value=? WHERE key=?').run(JSON.stringify(value),key);
  const shopDetails=()=>{
    const {managerSessionVersion,managerAdminId,...shop}=getSettings('shop');
    return shop;
  };
  function saveShop(shop,saved,session,configureManager) {
    const sameManager=managerIdOf(shop)===managerIdOf(saved);
    if(session.manager&&!sameManager)fail(403,'Войдите с логином и паролем, чтобы изменить Telegram ID менеджера.');
    if(managerIdOf(shop)&&(configureManager||saved.managerAdminId)){
      shop.managerAdminId=(sameManager?managerAdmin(saved)?.id:null)??session.admin_id;
      shop.managerSessionVersion=sameManager&&shop.managerAdminId===saved.managerAdminId&&saved.managerSessionVersion||token();
    }
    saveSettings('shop',shop);
  }
  const publicRatings=`(SELECT AVG(rating) FROM reviews WHERE product_id=p.id AND status='published') AS rating,
    (SELECT COUNT(*) FROM reviews WHERE product_id=p.id AND status='published') AS review_count`;
  const products=()=>productImages.serializeAll(db.prepare(`SELECT p.*, ${publicRatings}
    FROM products p WHERE p.deleted=0 ORDER BY p.sort_order,p.id DESC`).all()).map(serializeProductFlavors);
  const bannerPath=row=>row.image?`/api/banner-images/${row.id}?v=${digest(row.image)}`:'';
  const serializeBanner=row=>({...row,image:bannerPath(row)});
  const categories=()=>[...new Set([...getSettings('categories'),...db.prepare("SELECT DISTINCT category FROM products WHERE deleted=0 AND category!=''").all().map(p=>p.category)])].filter(Boolean);
  const bootstrap=()=>({
    products:products(),...loadOrderHistory(db),orderDelivery:db.prepare('SELECT order_id,delivered_at,last_error FROM order_notifications').all(),categories:categories(),
    orderNotifications:{error:notifier.error,configured:notifier.configured,registrationEnabled:notifier.registrationEnabled,recipientCount:notifier.recipientCount,pending:db.prepare('SELECT COUNT(*) AS count FROM order_notifications WHERE delivered_at IS NULL').get().count},
    reviews:reviewMedia.serialize(db.prepare('SELECT r.*,c.name AS customer_name,p.name AS product_name FROM reviews r JOIN customers c ON c.id=r.customer_id JOIN products p ON p.id=r.product_id ORDER BY r.created_at DESC').all()),
    sales:db.prepare('SELECT * FROM sales WHERE deleted=0 ORDER BY id DESC').all().map(row=>({...row,items:JSON.parse(row.items)})),
    purchases:db.prepare('SELECT * FROM purchases WHERE deleted=0 ORDER BY id DESC').all().map(p=>({...p,items:JSON.parse(p.items)})),
    writeoffs:db.prepare('SELECT id,reason,posted,total,comment,items,created_at FROM writeoffs WHERE deleted=0 ORDER BY id DESC').all()
      .map(row=>({...row,items:JSON.parse(row.items)})),
    referrals:referrals.adminList(),
    banners:db.prepare('SELECT * FROM banners ORDER BY id').all().map(serializeBanner),shop:shopDetails(),payment:getSettings('payment'),loyalty:getSettings('loyalty'),delivery:getSettings('delivery'),texts:getSettings('texts'),referral:getSettings('referral')
  });
  async function body(req,maxSize=/^\/api\/(?:products|banners|images)(?:\/\d+)?$/.test(req.url?.split('?')[0])?750000:65536) {
    if(!req.headers['content-type']?.startsWith('application/json')) fail(415,'Ожидается JSON.');
    let size=0; const chunks=[];
    for await(const chunk of req) { size+=chunk.length; if(size>maxSize) fail(413,'Слишком большой запрос.');chunks.push(chunk); }
    try { const value=JSON.parse(Buffer.concat(chunks).toString()); if(!value||typeof value!=='object'||Array.isArray(value)) fail(400,'Неверный JSON.'); return value; }
    catch { fail(400,'Неверный JSON.'); }
  }
  const server=createServer(async(req,res)=>{
    const json=(response,status,data,headers)=>sendJson(req,response,status,data,headers);
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','same-origin');
    try {
      let url;try {url=new URL(req.url,'http://localhost');}catch {fail(400,'Некорректный адрес запроса.');}
      const path=url.pathname,method=req.method;
      const embeddedAdmin=path==='/admin-miniapp'||path==='/admin-miniapp/';
      const miniPage=embeddedAdmin||['/miniapp','/miniapp/','/admin-miniapp/compact','/admin-miniapp/compact/'].includes(path);
      if(!miniPage)res.setHeader('X-Frame-Options','DENY');
      res.setHeader('Content-Security-Policy',`default-src 'self'; script-src 'self' ${miniPage ? 'https://telegram.org' : ''}; style-src 'self' 'unsafe-inline'; img-src 'self' data: ${embeddedAdmin?'blob:':miniPage?'https:':''}; ${embeddedAdmin?"media-src 'self' blob:; ":''}connect-src 'self'; frame-ancestors ${miniPage ? 'https://web.telegram.org https://*.telegram.org' : "'none'"}; base-uri 'self'; form-action 'self'`);
      const reviewFile=path.match(/^\/api\/review-media\/([a-f0-9-]{36})$/);
      if(reviewFile){if(!['GET','HEAD'].includes(method))fail(405,'Метод не поддерживается.');await reviewMedia.serve(req,res,reviewFile[1],url.searchParams,Boolean(getAdminSession(req)));return;}
      const bannerMatch=path.match(/^\/api\/banner-images\/(\d+)$/);
      if(bannerMatch) {
        if(!['GET','HEAD'].includes(method))fail(405,'Метод не поддерживается.');
        const banner=db.prepare('SELECT id,image,active FROM banners WHERE id=?').get(Number(bannerMatch[1]));
        if(!banner?.image||(!banner.active&&!getAdminSession(req)))fail(404,'Баннер не найден.');
        const hash=digest(banner.image);
        if(url.searchParams.get('v')!==hash)fail(404,'Изображение баннера изменилось.');
        const match=/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(banner.image);
        if(!match)fail(404,'Изображение не найдено.');
        const etag=`"${hash}"`;
        res.setHeader('Cache-Control',banner.active?'public, max-age=86400, immutable':'private, no-store');
        res.setHeader('ETag',etag);
        if(req.headers['if-none-match']===etag){res.writeHead(304);res.end();return;}
        const content=Buffer.from(match[2],'base64');
        res.writeHead(200,{'Content-Type':match[1],'Content-Length':content.length});res.end(method==='HEAD'?undefined:content);return;
      }
      const imageMatch=path.match(/^\/api\/images\/([a-f0-9-]{36})$/);
      if(imageMatch) {
        if(!['GET','HEAD'].includes(method))fail(405,'Метод не поддерживается.');
        const image=db.prepare('SELECT i.data,p.active,p.visible,p.stock,p.deleted FROM product_images i LEFT JOIN products p ON p.id=i.product_id WHERE i.id=?').get(imageMatch[1]);
        if(!image)fail(404,'Фотография не найдена.');
        const published=image.active===1&&image.visible===1&&image.stock>0&&image.deleted===0;
        if(!published&&!getAdminSession(req))fail(404,'Фотография не найдена.');
        const [,type,encoded]=/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(image.data);
        const etag=`"${imageMatch[1]}"`;
        res.setHeader('Cache-Control',published?'public, max-age=86400, immutable':'private, no-store');
        res.setHeader('ETag',etag);
        if(req.headers['if-none-match']===etag){res.writeHead(304);res.end();return;}
        const content=Buffer.from(encoded,'base64');
        res.writeHead(200,{'Content-Type':type,'Content-Length':content.length});
        res.end(method==='HEAD'?undefined:content);return;
      }
      if(path.startsWith('/api/')) {
        if(!['GET','POST','PATCH','DELETE'].includes(method)) fail(405,'Метод не поддерживается.');
        if(method!=='GET' && req.headers.origin) {
          let origin; try {origin=new URL(req.headers.origin);}catch {fail(403,'Недопустимый источник запроса.');}
          if(origin.host!==req.headers.host) fail(403,'Недопустимый источник запроса.');
        }
        if(path==='/api/health'&&method==='GET') return json(res,200,{ok:true});
        const adminMiniappRoute=path.match(/^\/api\/admin-miniapp\/(report|orders|document|action|logout)$/);
        if(adminMiniappRoute){
          if(method!=='POST')fail(405,'Метод не поддерживается.');
          const session=getMiniappSession(req);
          if(!session)fail(401,'Войдите в аккаунт администратора.');
          const endpoint=adminMiniappRoute[1];
          if(endpoint==='logout'){
            db.prepare('DELETE FROM sessions WHERE token=?').run(session.token);
            return json(res,200,{ok:true});
          }
          const [handle,maxSize]=adminMiniappEndpoints[endpoint];
          const payload=await body(req,maxSize);
          if(getMiniappSession(req)?.token!==session.token)fail(401,'Войдите в аккаунт администратора.');
          return json(res,200,handle(payload));
        }
        if(path==='/api/storefront'&&method==='GET') {
          const shop=shopDetails(), payment=getSettings('payment'), loyalty=getSettings('loyalty'), delivery=getSettings('delivery');
          delete shop.managerTelegramId;
          delete shop.managerTelegramUsername;
          const catalog=productImages.serializeAll(db.prepare(`SELECT p.id,p.name,p.sku,p.category,p.price,p.stock,p.views,p.image,p.description,p.short_description,p.card_badge,p.cashback_points,p.image_fit,p.flavors,p.flavor_details,${publicRatings}
            FROM products p WHERE p.active=1 AND p.visible=1 AND p.stock>0 AND p.deleted=0 ORDER BY p.sort_order,p.id DESC`).all(),true)
            .map(product=>serializeProductFlavors(product,{storefront:true})).filter(Boolean);
          const purchased=new Map(db.prepare(`SELECT i.product_id,SUM(i.quantity) AS quantity
            FROM orders o JOIN order_items i ON i.order_id=o.id
            WHERE o.stock_managed=1 AND o.deleted=0 AND o.status='completed' GROUP BY i.product_id`).all()
            .map(row=>[row.product_id,row.quantity]));
          const popularProductIds=catalog.slice().sort((a,b)=>
            (purchased.get(b.id)||0)-(purchased.get(a.id)||0) || b.views-a.views).map(product=>product.id);
          return json(res,200,{shop,balance_spend_step:orderBalanceSpendStep,cashback_percent:loyalty.percent,loyalty,metro_delivery_fee:delivery.fee,delivery,popular_product_ids:popularProductIds,payment,transfer_fee_per_item:payment.mode==='per_item'?payment.value:0,metro_lines:orderMetroLines,categories:[...new Set([...getSettings('categories'),...catalog.map(p=>p.category)])].filter(Boolean),referral:getSettings('referral'),reviews:storefrontReviews.list({limit:100}).items,products:catalog.map(({views,...product})=>product),banners:db.prepare('SELECT * FROM banners WHERE active=1 ORDER BY id').all().map(serializeBanner)});
        }
        if(path==='/api/storefront/referrals'&&method==='POST')return json(res,200,referrals.view(await body(req)));
        if(path==='/api/storefront/reviews'&&method==='GET'){
          const productId=url.searchParams.has('product_id')?num(Number(url.searchParams.get('product_id')),'Товар'):null;
          const offset=num(Number(url.searchParams.get('offset')||0),'Страница'),limit=num(Number(url.searchParams.get('limit')||20),'Количество',20);
          if(limit<1)fail(400,'Неверное количество отзывов.');
          return json(res,200,storefrontReviews.list({productId,sort:url.searchParams.get('sort')||'newest',media:url.searchParams.get('media')==='1',offset,limit}));
        }
        if(path==='/api/storefront/reviews/eligible'&&method==='POST'){
          const b=await body(req),productId=b.product_id===undefined?null:num(b.product_id,'Товар'),offset=num(b.offset??0,'Страница');
          return json(res,200,storefrontReviews.eligible(b.init_data,productId,offset));
        }
        if(path==='/api/storefront/reviews'&&method==='POST'){
          const result=storefrontReviews.create(await body(req));return json(res,result.repeated?200:201,result);
        }
        const uploadReview=path.match(/^\/api\/storefront\/reviews\/(\d+)\/(\d+)\/media$/);
        if(uploadReview&&method==='POST'){
          const c=storefrontReviews.customer(req.headers['x-telegram-init-data']);
          const file=await reviewMedia.upload(req,c,Number(uploadReview[1]),Number(uploadReview[2]),storefrontReviews.purchase);
          return json(res,201,{media:file});
        }
        if(['/api/storefront/profile','/api/storefront/balance'].includes(path)&&method==='POST') {
          if(!profileToken)fail(503,'Профиль временно недоступен.');
          const b=await body(req),user=verifiedTelegramUser(b.init_data,profileToken);
          if(!user)fail(401,'Откройте магазин заново через Telegram, чтобы загрузить профиль.');
          if(path==='/api/storefront/balance')return json(res,200,{balance:loadStorefrontBalance(db,user.id)});
          if(b.reviews_before!==undefined&&(!Number.isSafeInteger(b.reviews_before)||b.reviews_before<=0))fail(400,'Неверная страница отзывов.');
          return json(res,200,loadStorefrontProfile(db,user.id,b.reviews_before??null,rows=>reviewMedia.serialize(rows,{privateAccess:true})));
        }
        if(path==='/api/storefront/orders/list'&&method==='POST'){
          const b=await body(req);if(b.before!==undefined&&(!Number.isSafeInteger(b.before)||b.before<=0))fail(400,'Неверная страница заказов.');
          return json(res,200,customerHistory.list(b.init_data,b.before??null));
        }
        const ownOrder=path.match(/^\/api\/storefront\/orders\/(\d+)(\/cancel)?$/);
        if(ownOrder&&method==='POST'){
          const b=await body(req),id=Number(ownOrder[1]);if(!Number.isSafeInteger(id)||id<=0)fail(400,'Неверный заказ.');
          return json(res,200,{order:ownOrder[2]?customerHistory.cancel(id,b.init_data):customerHistory.order(id,b.init_data)});
        }
        if(path==='/api/storefront/transactions'&&method==='POST'){
          const b=await body(req);if(b.before!==undefined&&(typeof b.before!=='string'||b.before.length>300))fail(400,'Неверная страница начислений.');
          return json(res,200,customerHistory.balanceHistory(b.init_data,b.before??null));
        }
        if(path==='/api/storefront/orders'&&method==='POST') {
          const b=await body(req);
          const {managerTelegramId,managerTelegramUsername}=getSettings('shop');
          const result=storefrontOrders.create(b);
          if(!result.repeated)void notifier.flush().catch(()=>console.warn('[Бот заказов] Не удалось обработать очередь уведомлений.'));
          if(result.order.status!=='cancelled'){
            if(managerTelegramId)result.order.manager_telegram_id=managerTelegramId;
            const linked=managerTelegramId && adminBotId
              ? db.prepare('SELECT username FROM admin_telegram_links WHERE bot_id=? AND telegram_id=?').get(adminBotId,Number(managerTelegramId))
              : null;
            const username=managerTelegramUsername||linked?.username;
            if(telegramUsernamePattern.test(username||''))result.order.manager_telegram_username=username;
          }
          return json(res,result.repeated?200:201,{order:result.order});
        }
        const productView=path.match(/^\/api\/storefront\/products\/(\d+)\/view$/);
        if(productView&&method==='POST') {
          const payload=req.headers['content-type']?.startsWith('application/json')&&(Number(req.headers['content-length'])>0||req.headers['transfer-encoding'])?await body(req):{};
          const view=recordProductView(db,req,{productId:Number(productView[1]),body:payload,secureCookie,botToken});
          if(!view)fail(404,'Товар не найден.');
          return json(res,200,{ok:true,counted:view.counted},view.headers);
        }
        if(path==='/api/admin-miniapp/telegram-login'&&method==='POST'){
          const {init_data}=await body(req,24000);
          const user=telegramAdminUser(init_data);
          const shop=getSettings('shop');
          if(String(user.id)!==managerIdOf(shop))fail(403,'Автовход доступен для Telegram ID менеджера из настроек магазина.');
          const admin=managerAdmin(shop);
          if(!admin)fail(409,'Войдите с паролем и сохраните Telegram ID менеджера в настройках магазина.');
          if(!shop.managerSessionVersion||!shop.managerTelegramUsername&&user.username){
            shop.managerAdminId=admin.id;
            shop.managerSessionVersion||=token();
            shop.managerTelegramUsername||=user.username;
            saveSettings('shop',shop);
          }
          return createAdminSession(req,res,admin,true,shop);
        }
        const miniappLogin=path==='/api/admin-miniapp/login';
        if((path==='/api/auth/login'||miniappLogin)&&method==='POST') {
          const b=await body(req);
          const username=str(b.username,'Логин',80),password=passwordValue(b.password);
          const admin=db.prepare('SELECT * FROM admins WHERE username=?').get(username);
          await checkAdminPassword(req,admin,password);
          return createAdminSession(req,res,admin,miniappLogin);
        }
        const session=getAdminSession(req);
        if(!session) fail(401,'Войдите в аккаунт администратора.');
        if(method!=='GET'&&req.headers['x-csrf-token']!==session.csrf) fail(403,'Сессия запроса недействительна. Обновите страницу.');
        if(path==='/api/broadcasts'&&method==='GET'){
          const canTest=Boolean(botToken&&managerIdOf(getSettings('shop')));
          return json(res,200,{...storefrontBot.broadcasts.list(),canTest});
        }
        if(path==='/api/broadcasts/test'&&method==='POST'){
          const input=await body(req,750000);
          if(getAdminSession(req)?.token!==session.token)fail(401,'Войдите в аккаунт администратора.');
          const managerId=managerIdOf(getSettings('shop'));
          if(!managerId)fail(403,'Укажите Telegram ID менеджера в настройках магазина.');
          await storefrontBot.testBroadcast(managerId,input);
          return json(res,200,{ok:true});
        }
        if(path==='/api/broadcasts'&&method==='POST'){
          const result=storefrontBot.broadcasts.create(await body(req,750000));
          return json(res,result.repeated?200:201,result);
        }
        if(path==='/api/admin-miniapp/manager-contact'&&method==='POST'){
          const {init_data}=await body(req,24000);
          const user=telegramAdminUser(init_data);
          if(getMiniappSession(req)?.token!==session.token)fail(401,'Откройте настройки из админ-бота.');
          const shop=getSettings('shop');
          saveShop({...shop,managerTelegramId:String(user.id),managerTelegramUsername:user.username},shop,session,true);
          return json(res,200,{ok:true});
        }
        if(path==='/api/order-notifications/test'&&method==='POST'){
          return json(res,200,await notifier.testDelivery());
        }
        if(path==='/api/auth/me'&&method==='GET') return json(res,200,{username:session.username,csrf:session.csrf});
        const pushCookie = (id, age) => `order_push_device=${id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${secureCookie?'; Secure':''}`;
        if(path==='/api/auth/logout'&&method==='POST') {
          if(req.headers.authorization!==undefined){
            db.prepare('DELETE FROM sessions WHERE token=?').run(session.token);
            return json(res,200,{ok:true});
          }
          const device=req.headers.cookie?.match(/(?:^|;\s*)order_push_device=([a-f0-9]{64})(?:;|$)/)?.[1];
          if(device)orderPush.unsubscribe(session.admin_id,device);
          db.prepare('DELETE FROM sessions WHERE token=?').run(session.token);
          return json(res,200,{ok:true},{'Set-Cookie':[`session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secureCookie?'; Secure':''}`,pushCookie('',0)]});
        }
        if(path==='/api/order-push'&&req.headers.authorization!==undefined)fail(403,'Подключите уведомления в веб-панели.');
        if(path==='/api/order-push'&&method==='GET')return json(res,200,{publicKey:orderPush.publicKey()});
        if(path==='/api/order-push'&&method==='POST') {
          const subscription=await body(req,4096);
          if(getSession(req)?.token!==session.token)fail(401,'Войдите в аккаунт администратора.');
          const device=orderPush.subscribe(session.admin_id,subscription);
          return json(res,200,{ok:true},{'Set-Cookie':pushCookie(device,365*86400)});
        }
        if(path==='/api/order-alerts'&&method==='GET') {
          const ids=db.prepare("SELECT id FROM orders WHERE status='new' AND deleted=0 ORDER BY id DESC").all().map(row=>row.id);
          return json(res,200,{ids});
        }
        if(path==='/api/bootstrap'&&method==='GET') return json(res,200,{...bootstrap(),cashback_percent:getSettings('loyalty').percent,user:{username:session.username,csrf:session.csrf,telegram:{enabled:Boolean(adminBotId)}}});
        if(path==='/api/images'&&method==='POST') return json(res,201,{image:productImages.upload((await body(req)).image)});
        const customerBalance=path.match(/^\/api\/customers\/(\d+)\/balance$/);
        if(customerBalance){
          const id=Number(customerBalance[1]);
          if(method==='GET')return json(res,200,customerBalances.read(id));
          if(method==='PATCH')return json(res,200,customerBalances.set(id,await body(req),session.admin_id));
          fail(405,'Метод не поддерживается.');
        }
        if(path==='/api/products/bulk'&&method==='PATCH'){
          const {ids,action}=await body(req);
          if(!Array.isArray(ids)||!ids.length||ids.some(id=>!Number.isSafeInteger(id)||id<1)){
            fail(400,'Выберите товары.');
          }
          choice(action,['archive','restore','hide','delete']);
          const assignment={archive:'active=0',restore:'active=1',hide:'visible=0',delete:'deleted=1'}[action];
          const result=db.prepare(`UPDATE products SET ${assignment} WHERE deleted=0 AND id IN (SELECT value FROM json_each(?))`)
            .run(JSON.stringify(ids));
          return json(res,200,{updated:result.changes});
        }
        const flavorVisibility=path.match(/^\/api\/products\/(\d+)\/flavor-visibility$/);
        if(flavorVisibility&&method==='PATCH'){
          const {name,visible}=await body(req);
          const id=Number(flavorVisibility[1]),variant=flavorName(name,str,fail);
          bool(visible);
          const saved=db.prepare('SELECT stock,flavors,flavor_details FROM products WHERE id=? AND deleted=0').get(id);
          if(!saved)fail(404,'Товар не найден.');
          const inventory=readProductFlavors(saved);
          const option=inventory.flavors.get(variant);
          if(!option)fail(404,'Опция не найдена.');
          if(visible)delete option.visible;
          else option.visible=false;
          writeProductFlavors(db,id,inventory);
          return json(res,200,{ok:true});
        }
        const productVariants=path.match(/^\/api\/products\/(\d+)\/flavors$/);
        if(productVariants&&['POST','PATCH','DELETE'].includes(method)){
          const {name}=await body(req);
          if(getAdminSession(req)?.token!==session.token)fail(401,'Войдите в аккаунт администратора.');
          const id=Number(productVariants[1]),variant=flavorName(name,str,fail);
          const saved=db.prepare('SELECT stock,flavors,flavor_details FROM products WHERE id=? AND deleted=0').get(id);
          if(!saved)fail(404,'Товар не найден.');
          const inventory=readProductFlavors(saved);
          if(method==='POST'){
            if([...inventory.flavors.keys()].some(name=>flavorKey(name)===flavorKey(variant)))fail(409,'Вкус с таким названием уже есть.');
            if(inventory.flavors.size>=50)fail(400,'Можно добавить до 50 вкусов.');
            if(!inventory.flavors.size)inventory.tracked=true;
            inventory.flavors.set(variant,{name:variant,stock:0,markup:0,...(!inventory.tracked?{awaiting_stock:true}:{})});
          }else if(method==='PATCH'){
            const option=inventory.flavors.get(variant);
            if(!option)fail(404,'Вкус не найден.');
            if(option.stock!==0||!inventory.tracked&&!option.awaiting_stock)fail(409,'Можно убрать вкус с нулевым остатком.');
            option.hide_empty=true;
            delete option.visible;
          }else{
            const option=inventory.flavors.get(variant);
            if(!option)fail(404,'Вкус не найден.');
            if(option.stock)fail(409,'Сначала спишите остаток вкуса.');
            const ordered=db.prepare('SELECT 1 FROM order_items i JOIN orders o ON o.id=i.order_id WHERE i.product_id=? AND i.stock_flavor=? AND o.deleted=0 LIMIT 1').get(id,variant);
            const documented=['purchases','sales','writeoffs'].some(table=>db.prepare(`SELECT 1 FROM ${table} d,
              json_each(d.items) item, json_each(item.value,'$.flavors') flavor WHERE d.deleted=0
              AND json_extract(item.value,'$.product_id')=? AND json_extract(flavor.value,'$.name')=? LIMIT 1`).get(id,variant));
            if(ordered||documented)fail(409,'Вкус есть в истории заказа или документа. Его можно скрыть.');
            inventory.flavors.delete(variant);
          }
          writeProductFlavors(db,id,inventory);
          return json(res,method==='POST'?201:200,{ok:true});
        }
        const match=path.match(/^\/api\/(products|customers|orders|reviews|banners)\/(\d+)$/);
        if(match) {
          const [,table,idText]=match; const id=Number(idText);
          if(!db.prepare(`SELECT id FROM ${table} WHERE id=?`).get(id)) fail(404,'Запись не найдена.');
          if(method==='DELETE'&&['products','customers','orders'].includes(table)) {if(table==='orders')storefrontOrders.update(id,undefined,true);else db.prepare(`UPDATE ${table} SET deleted=1 WHERE id=?`).run(id);return json(res,200,{ok:true});}
          if(method==='DELETE'&&table==='reviews') {await reviewMedia.removeReview(id);return json(res,200,{ok:true});}
          if(method==='DELETE'&&table==='banners') {db.prepare('DELETE FROM banners WHERE id=?').run(id);return json(res,200,{ok:true});}
          if(method!=='PATCH') fail(405,'Метод не поддерживается.');
          const b=await body(req);
          if(table==='products') {
            if(b.visible===0||b.visible===1)b.visible=Boolean(b.visible);
            if(Object.keys(b).length===1&&'image_fit' in b){db.prepare('UPDATE products SET image_fit=? WHERE id=?').run(choice(b.image_fit,['auto','contain','cover']),id);return json(res,200,{ok:true});}
            if(Object.keys(b).length===1&&'sort_order' in b){db.prepare('UPDATE products SET sort_order=? WHERE id=?').run(num(b.sort_order,'Сортировка',1000000),id);return json(res,200,{ok:true});}
            if(Object.keys(b).length===1&&'visible' in b){const saved=db.prepare('SELECT stock FROM products WHERE id=?').get(id);if(b.visible&&saved.stock===0)fail(400,'Нет остатка. Сначала оформите закупку.');db.prepare('UPDATE products SET visible=? WHERE id=?').run(bool(b.visible),id);return json(res,200,{ok:true});}
            if(Object.keys(b).length===1&&'active' in b){db.prepare('UPDATE products SET active=? WHERE id=?').run(bool(b.active),id);return json(res,200,{ok:true});}
            const saved=db.prepare('SELECT * FROM products WHERE id=?').get(id);
            if(b.stock!==undefined&&b.stock!==saved.stock)fail(400,'Остатки изменяются через документы закупки.');
            b.sku??=saved.sku;b.short_description??=saved.short_description;b.card_badge??=saved.card_badge;b.cashback_points??=saved.cashback_points;b.stock??=saved.stock;
            const p=validateProduct(b),sort=num(b.sort_order??saved.sort_order,'Сортировка',1000000),fit=choice(b.image_fit??saved.image_fit,['auto','contain','cover']);
            db.exec('BEGIN IMMEDIATE');
            try {
              const inventory=readProductFlavors(saved);
              if(b.flavors!==undefined){
                const names=validateFlavors(b.flavors);
                const removed=[...inventory.flavors.values()].filter(option=>!names.includes(option.name));
                for(const option of removed){
                  const reserved=option.stock||db.prepare('SELECT 1 FROM order_items i JOIN orders o ON o.id=i.order_id WHERE i.product_id=? AND i.stock_flavor=? AND o.reserved=1 LIMIT 1').get(id,option.name);
                  if(reserved)fail(409,'Нельзя удалить или переименовать вкус с остатком или резервом.');
                }
                inventory.flavors=new Map(names.map(name=>[name,inventory.flavors.get(name)??{name,stock:0,markup:0}]));
                writeProductFlavors(db,id,inventory);
              }
              for(const option of inventory.flavors.values())validateFlavorPrice(b.price,option.markup,fail);
              db.prepare('UPDATE products SET name=?,sku=?,category=?,price=?,cost=?,stock=?,active=?,image=?,description=?,short_description=?,card_badge=?,cashback_points=?,sort_order=?,image_fit=? WHERE id=?').run(...p,sort,fit,id);
              productImages.replace(id,b,saved);
              if(b.visible!==undefined){if(b.visible&&saved.stock===0)fail(400,'Нет остатка. Сначала оформите закупку.');db.prepare('UPDATE products SET visible=? WHERE id=?').run(bool(b.visible),id);}
              db.exec('COMMIT');
            } catch(error){db.exec('ROLLBACK');throw error;}
          } else if(table==='customers') {
            if(Object.keys(b).length===1&&'banned' in b){const banned=bool(b.banned);db.prepare("UPDATE customers SET banned=?,status=? WHERE id=?").run(banned,banned?'banned':'active',id);}
            else {const saved=db.prepare('SELECT email,city FROM customers WHERE id=?').get(id);const c=validateCustomer({...b,email:b.email??saved.email,city:b.city??saved.city});db.prepare('UPDATE customers SET name=?,username=?,phone=?,email=?,city=?,status=?,banned=? WHERE id=?').run(...c,id);}
          }
          else if(table==='orders'){
            const status=choice(b.status,['new','accepted','completed','cancelled']);
            const expected=b.expected_status===undefined?undefined:choice(b.expected_status,['new','accepted','completed','cancelled']);
            storefrontOrders.update(id,status,false,expected);
          }
          else if(table==='reviews') db.prepare('UPDATE reviews SET status=? WHERE id=?').run(choice(b.status,['pending','published','hidden']),id);
          else if(table==='banners') {
            const saved=db.prepare('SELECT id,image,description,link FROM banners WHERE id=?').get(id);
            if(b.image===undefined||b.image===bannerPath(saved))b.image=saved.image;
            b.description??=saved.description;b.link??=saved.link;
            db.prepare('UPDATE banners SET title=?,subtitle=?,color=?,link=?,active=?,image=?,description=? WHERE id=?').run(...validateBanner(b),id);
          }
          return json(res,200,{ok:true});
        }
        if(path==='/api/categories'&&method==='POST') {const b=await body(req);const name=str(b.name,'Категория',80);saveSettings('categories',[...new Set([...getSettings('categories'),name])]);return json(res,201,{name});}
        if(path==='/api/categories/order'&&method==='PATCH') {
          const names=(await body(req)).names,current=categories();
          if(!Array.isArray(names)||names.length!==current.length||new Set(names).size!==names.length||names.some(name=>typeof name!=='string'||!current.includes(name)))fail(409,'Список категорий изменился. Обновите панель и повторите сортировку.');
          saveSettings('categories',names);return json(res,200,{categories:names});
        }
        if(path==='/api/categories'&&method==='DELETE') {
          const name=str((await body(req)).name,'Категория',80);
          if(!categories().includes(name))fail(404,'Категория не найдена.');
          db.exec('BEGIN IMMEDIATE');
          try {
            saveSettings('categories',getSettings('categories').filter(value=>value!==name));
            db.prepare("UPDATE products SET category='' WHERE category=? AND deleted=0").run(name);
            db.exec('COMMIT');
          }catch(error){db.exec('ROLLBACK');throw error;}
          return json(res,200,{ok:true});
        }
        if(path==='/api/customers/import'&&method==='POST'){
          const {text}=await body(req,600000);
          if(getAdminSession(req)?.token!==session.token)fail(401,'Войдите в аккаунт администратора.');
          return json(res,200,importTelegramCustomers(db,text,fail));
        }
        if(path==='/api/customers'&&method==='POST') {const c=validateCustomer(await body(req));const result=db.prepare('INSERT INTO customers (name,username,phone,email,city,status,banned,joined,referral_code) VALUES (?,?,?,?,?,?,?,?,?)').run(...c,new Date().toISOString(),token().slice(0,12));return json(res,201,{id:Number(result.lastInsertRowid)});}
        if(path==='/api/products'&&method==='POST') {
          const {id,repeated}=createProduct(await body(req));
          return json(res,repeated?200:201,{id});
        }
        if(path==='/api/banners'&&method==='POST') {const p=validateBanner(await body(req));const r=db.prepare('INSERT INTO banners (title,subtitle,color,link,active,image,description) VALUES (?,?,?,?,?,?,?)').run(...p);return json(res,201,{id:Number(r.lastInsertRowid)});}
        const documentMatch=path.match(/^\/api\/(purchases|sales|writeoffs)(?:\/(\d+))?$/);
        if(documentMatch&&['POST','PATCH','DELETE'].includes(method)){
          const kind={purchases:'purchase',sales:'sale',writeoffs:'writeoff'}[documentMatch[1]];
          const id=documentMatch[2]?Number(documentMatch[2]):null;
          if((method==='POST'&&id)||(method!=='POST'&&!id))fail(405,'Метод не поддерживается.');
          const result=method==='DELETE'?documents.remove(kind,id):documents.save(kind,id,await body(req,1024*1024));
          return json(res,method==='POST'&&!result.repeated?201:200,result);
        }
        const transactionMatch=path.match(/^\/api\/transactions\/(\d+)$/);
        if(transactionMatch&&['PATCH','DELETE'].includes(method)){
          const id=Number(transactionMatch[1]);if(!db.prepare('SELECT id FROM transactions WHERE id=? AND deleted=0').get(id))fail(404,'Операция не найдена.');
          if(db.prepare('SELECT id FROM purchases WHERE transaction_id=? AND deleted=0 UNION ALL SELECT id FROM sales WHERE transaction_id=? AND deleted=0').get(id,id))fail(409,'Измените или удалите связанный документ закупки или продажи.');
          if(method==='DELETE')db.prepare('UPDATE transactions SET deleted=1 WHERE id=?').run(id);
          else{const value=await body(req),amount=num(value.amount,'Сумма');if(!amount)fail(400,'Сумма должна быть больше нуля.');db.prepare('UPDATE transactions SET type=?,category=?,description=?,amount=? WHERE id=?').run(choice(value.type,['income','expense']),str(value.category,'Категория',80),str(value.description,'Описание'),amount,id);}
          return json(res,200,{ok:true});
        }
        if(path==='/api/transactions'&&method==='POST') {
          const b=await body(req);const amount=num(b.amount,'Сумма');if(!amount) fail(400,'Сумма должна быть больше нуля.');
          const r=db.prepare('INSERT INTO transactions (type,category,description,amount,created_at) VALUES (?,?,?,?,?)').run(choice(b.type,['income','expense']),str(b.category,'Категория',80),str(b.description,'Описание'),amount,new Date().toISOString());return json(res,201,{id:Number(r.lastInsertRowid)});
        }
        if(path==='/api/settings/shop'&&method==='PATCH') {
          const b=await body(req), saved=getSettings('shop'), shop={};
          if(getAdminSession(req)?.token!==session.token)fail(401,'Войдите в аккаунт администратора.');
          b.address??=saved.address;
          for(const key of ['name','headline','description','phone','address','hours']) {
            shop[key]=b[key]===undefined?(saved[key]??''):str(b[key],key,key==='description'?2000:200,key==='name');
          }
          const bot=str(b.botUsername??saved.botUsername??'gas_shop_vape_bot','Имя бота',32,false).replace(/^@/,'');
          if(bot&&!/^[A-Za-z0-9_]{5,32}$/.test(bot))fail(400,'Проверьте имя Telegram-бота.');
          shop.botUsername=bot;
          const managerInput=b.managerTelegramId??saved.managerTelegramId??'';
          const managerId=typeof managerInput==='string'?managerInput.trim():null;
          if(managerId===null||(managerId&&(!/^[1-9][0-9]{0,15}$/.test(managerId)||!Number.isSafeInteger(Number(managerId))))) {
            fail(400,'Укажите числовой Telegram ID менеджера, например 123456789.');
          }
          shop.managerTelegramId=managerId;
          const savedUsername=saved.managerTelegramUsername??'';
          const managerUsername=str(b.managerTelegramUsername??savedUsername,'Username менеджера',33,false).replace(/^@/,'');
          if(managerUsername&&!telegramUsernamePattern.test(managerUsername))fail(400,'Проверьте username менеджера в Telegram.');
          shop.managerTelegramUsername=managerId!==managerIdOf(saved)&&managerUsername===savedUsername?'':managerUsername;
          saveShop(shop,saved,session,b.managerTelegramId!==undefined);
          return json(res,200,{ok:true});
        }
        if(path==='/api/settings/loyalty'&&method==='PATCH'){
          const b=await body(req);
          const mode=choice(b.mode,['percent','per_item']);
          const percent=referralPercent(b.percent);
          const maxSpendPercent=num(b.maxSpendPercent,'Максимум списания',100);
          saveSettings('loyalty',{mode,percent,maxSpendPercent});
          return json(res,200,{ok:true});
        }
        if(path==='/api/settings/delivery'&&method==='PATCH'){
          const b=await body(req);
          const fee=num(b.fee,'Цена доставки');
          const freeFrom=b.freeFrom===null?null:num(b.freeFrom,'Бесплатно от');
          saveSettings('delivery',{fee,addressFee:fee,freeFrom});
          return json(res,200,{ok:true});
        }
        if(path==='/api/settings/payment'&&method==='PATCH') {
          saveSettings('payment',checkoutSettings(await body(req),fail));
          return json(res,200,{ok:true});
        }
        if(path==='/api/settings/texts'&&method==='PATCH') {
          const texts=messageSettings(await body(req),fail);
          const previous=getSettings('texts');
          if(texts.welcome) texts.welcomeSince=previous.welcome ? previous.welcomeSince : Math.floor(Date.now()/1000);
          saveSettings('texts',texts);
          return json(res,200,{ok:true});
        }
        if(path==='/api/settings/referral'&&method==='PATCH') {const b=await body(req);saveSettings('referral',{enabled:Boolean(bool(b.enabled)),bonus:num(b.bonus===undefined?(getSettings('referral').bonus??100):b.bonus,'Бонус',100000),percent:referralPercent(b.percent===undefined?(getSettings('referral').percent??5):b.percent),minPayout:num(b.minPayout===undefined?(getSettings('referral').minPayout??0):b.minPayout,'Минимальная выплата',1000000)});return json(res,200,{ok:true});}
        if(path==='/api/auth/password'&&method==='POST') {
          const b=await body(req);const current=passwordValue(b.current);const next=passwordValue(b.password);
          if(next.length<12) fail(400,'Новый пароль должен содержать не менее 12 символов.');
          const admin=db.prepare('SELECT * FROM admins WHERE id=?').get(session.admin_id);
          const replacement=await passwordWork(async()=>{
            if(!await verifyPasswordAsync(current,admin.password))fail(400,'Текущий пароль неверен.');
            return hashPasswordAsync(next);
          });
          if(getAdminSession(req)?.token!==session.token)fail(401,'Войдите в аккаунт администратора.');
          if(!db.prepare('UPDATE admins SET password=? WHERE id=? AND password=?').run(replacement,admin.id,admin.password).changes)fail(409,'Пароль уже изменён. Повторите вход.');
          db.prepare('DELETE FROM sessions WHERE admin_id=? AND token!=?').run(admin.id,session.token);return json(res,200,{ok:true});
        }
        fail(404,'Маршрут не найден.');
      }
      if(method!=='GET'&&method!=='HEAD') fail(405,'Метод не поддерживается.');
      if(!serveStatic(req,res,path))fail(404,'Страница не найдена.');
    }catch(error) {
      if(res.headersSent) {res.end();return;}
      const conflict=error.code?.includes('CONSTRAINT_UNIQUE')||error.message?.includes('UNIQUE constraint');
      const status=error.status||(conflict?409:500);
      if(status===500) console.error(error);
      json(res,status,{error:conflict?'Этот артикул уже используется.':status===500?'Ошибка сервера. Повторите попытку.':error.message});
    }
  });
  server.requestTimeout=90000;
  server.headersTimeout=20000;
  server.on('listening',()=>{notifier.start();orderPush.start();storefrontBot.start();});
  server.on('close',()=>{notifier.stop();orderPush.stop();storefrontBot.stop();reviewMedia.stop();db.close();});
  return {server,db,notifier,orderPush,storefrontBot};
}

function validateCustomer(b) {
 const email=str(b.email??'','Email',200,false);
 if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))fail(400,'Проверьте Email.');
 const phone=str(b.phone??'','Телефон',40,false);
 if(phone&&!/^[+\d\s()\-]{3,40}$/.test(phone))fail(400,'Проверьте телефон.');
 const status=choice(b.status,['active','pending','banned']);
 return [str(b.name,'Имя'),str(b.username??'','Username',80,false),phone,email,str(b.city??'','Город',100,false),status,Number(status==='banned')];
}

function validateFlavors(values) {
  if(!Array.isArray(values)||values.length>50)fail(400,'Добавьте до 50 вкусов.');
  const flavors=values.map(value=>flavorName(value,str,fail));
  if(new Set(flavors.map(flavorKey)).size!==flavors.length)fail(400,'Названия вкусов должны различаться.');
  return flavors;
}

function validateProductBadge(value) {
  const badge=str(value??'','Плашка на карточке',32,false);
  if(!badge.isWellFormed()||/\p{Cc}/u.test(badge))fail(400,'Укажите текст плашки в одну строку.');
  return badge;
}

function validateProduct(b) {
  return [str(b.name,'Название'),str(b.sku,'Артикул',40),str(b.category??'','Категория',80,false),num(b.price,'Цена'),num(b.cost,'Закупочная цена'),num(b.stock,'Остаток',1000000),bool(b.active),'',str(b.description,'Описание',2000,false),str(b.short_description??'','Краткое описание',2000,false),validateProductBadge(b.card_badge),num(b.cashback_points??0,'Кэшбек',1000000)];
}
function validateBanner(b) {
  if(!/^#[0-9a-f]{6}$/i.test(b.color)) fail(400,'Некорректный цвет.');
  return [str(b.title,'Заголовок',120),str(b.subtitle,'Подзаголовок',240,false),b.color,safeLink(b.link??''),bool(b.active),imageValue(b.image??''),str(b.description??'','Описание акции',10000,false)];
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const host=process.env.HOST||'127.0.0.1'; const port=Number(process.env.PORT||3000);
  const {server}=createApp();server.listen(port,host,()=>console.log(`Сервер панели управления запущен на ${host}:${port}`));
}
