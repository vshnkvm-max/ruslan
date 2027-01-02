import { enableReviewPhotoViewer } from './review-photo.js';
import { documentDay, documentParties, documentTimestamp, orderRevenueTimestamp } from './document-dates.js';
import { deliveryDefaults } from './checkout-delivery.js';
import { draftFlavor, findFlavor, openVariantBulk } from './variant-bulk.js';
import { loyaltyDefaults, orderCashback } from './checkout-loyalty.js';
import { paymentDefaults } from './checkout-payment.js';
import { inventoryReport, periods, reportToday } from './admin-report.js';
import { statisticsChart } from './admin-report-view.js';
import { catalogHref, catalogRoute, catalogSortModes, sortCatalogProducts, renderCatalog, renderCatalogResults, renderProductDetails, renderProductTab } from './admin-catalog-view.js';
import { readMiniappSession, saveMiniappSession } from './admin-miniapp-session.js';

const $ = (selector, root=document) => root.querySelector(selector);
const e = value => String(value ?? '').replace(/[&<>"']/g, s=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[s]));
const money = value => new Intl.NumberFormat('ru-RU',{maximumFractionDigits:0}).format(value)+' ₽';
const dateTime=value=>new Intl.DateTimeFormat('ru-RU',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(value));
const customerBadge=c=>`<span class="badge ${c.banned?'cancelled':c.status==='pending'?'pending':'published'}">${c.banned?'Заблокирован':c.status==='pending'?'В ожидании':'Активный'}</span>`;
const date = value => new Intl.DateTimeFormat('ru-RU',{day:'2-digit',month:'short',year:'numeric'}).format(new Date(value));
const formatMeetingDate = value => value ? value.split('-').reverse().join('.') : '—';
const embeddedAdmin=/^\/admin-miniapp\/?$/.test(location.pathname);
const embeddedPhone=embeddedAdmin?window.matchMedia('(max-width: 760px)'):null;
let embeddedSession=embeddedAdmin?readMiniappSession():'';
let telegramSdkReady;
const adminTelegram=()=>window.Telegram?.WebApp;
function setEmbeddedSession(value,remember=true) {
 saveMiniappSession(remember?value:'',embeddedSession);
 embeddedSession=value;
}
if(embeddedAdmin){
 document.body.classList.add('embedded-admin');
 const telegramScript=document.createElement('script');
 telegramScript.src='https://telegram.org/js/telegram-web-app.js';
 telegramSdkReady=new Promise(resolve=>{
  const timeout=setTimeout(resolve,8000);
  const settled=()=>{clearTimeout(timeout);resolve();};
  telegramScript.addEventListener('error',settled,{once:true});
  telegramScript.addEventListener('load',()=>{
   adminTelegram()?.ready?.();
   adminTelegram()?.expand?.();
   settled();
  },{once:true});
 });
 document.head.append(telegramScript);
}
const adminMediaSource=value=>`${embeddedAdmin&&/^\/api\/(images|banner-images|review-media)\//.test(value)?'data-admin-src':'src'}="${e(value)}"`;

function watchEmbeddedMedia() {
 const selector='img[data-admin-src],video[data-admin-src]';
 const media=new Map();
 async function load(element) {
  const entry=media.get(element);
  if(!entry||!element.isConnected||!embeddedSession)return;
  try {
   const response=await fetch(element.dataset.adminSrc,{
    credentials:'omit',headers:{Authorization:'Bearer '+embeddedSession},signal:entry.request.signal,redirect:'error'
   });
   if(!response.ok)return;
   const blob=await response.blob();
   if(!element.isConnected||entry.request.signal.aborted)return;
   entry.url=URL.createObjectURL(blob);
   element.src=entry.url;
  }catch { /* The element stays in place if its media is unavailable. */ }
 }
 const visible=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{
  for(const entry of entries){
   if(!entry.isIntersecting)continue;
   visible.unobserve(entry.target);
   void load(entry.target);
  }
 },{rootMargin:'120px'}):null;
 const roots=[$('#app'),$('#overlay-root')];
 const changes=new MutationObserver(()=>{
  for(const [element,entry] of media){
   if(element.isConnected)continue;
   visible?.unobserve(element);
   entry.request.abort();
   if(entry.url)URL.revokeObjectURL(entry.url);
   media.delete(element);
  }
  for(const root of roots)for(const element of root.querySelectorAll(selector)){
   if(media.has(element))continue;
   media.set(element,{request:new AbortController()});
   if(visible)visible.observe(element);
   else void load(element);
  }
 });
 for(const root of roots)changes.observe(root,{childList:true,subtree:true});
}
if(embeddedAdmin)watchEmbeddedMedia();

const paths={
 grid:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
 box:'m3 7 9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5 M12 12v10 M7.5 4.5l9 5',
 users:'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M16 3a4 4 0 0 1 0 8 M22 21v-2a4 4 0 0 0-3-3.87 M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
 bag:'M4 7h16l1 14H3z M8 7V6a4 4 0 0 1 8 0v1',
 wallet:'M20 8V5H5a3 3 0 0 0 0 6h16v10H5a3 3 0 0 1-3-3V8 M16 11v6h5 M17 14h1',
 star:'m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9z',
 gift:'M3 8h18v4H3z M5 12v9h14v-9 M12 8v13 M12 8H7.5A2.5 2.5 0 1 1 10 5.5z M12 8h4.5A2.5 2.5 0 1 0 14 5.5z',
 edit:'m16 3 5 5-12 12-6 1 1-6z M14 5l5 5',
 settings:'M9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
 search:'M21 21l-5-5 M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0',
 plus:'M12 5v14 M5 12h14', arrow:'M7 17 17 7 M7 7h10v10', down:'m6 9 6 6 6-6',
 chevron:'m9 5 7 7-7 7', check:'m5 12 4 4L19 6', close:'m6 6 12 12 M6 18 18 6',
 back:'M20 12H4 M10 6l-6 6 6 6', folder:'M3 6h7l2 3h9v10H3z', more:'M5 12h1m5 0h1m5 0h1',
 send:'m22 3-7 18-4-8-8-4 19-6z M11 13l11-10', calendar:'M3 6h18v15H3z M7 3v6 M17 3v6 M3 11h18',
 pin:'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0z M15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
 filter:'M4 7h16 M7 12h10 M10 17h4', download:'M12 3v12 m-5-5 5 5 5-5 M4 17v4h16v-4',
 eye:'M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7 M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
 bell:'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9 M10 21h4',
 logout:'M9 3H4v18h5 M13 8l5 4-5 4 M8 12h13', link:'M10 13a5 5 0 0 0 7 .5l3-3a5 5 0 0 0-7-7l-2 2 M14 11a5 5 0 0 0-7-.5l-3 3a5 5 0 0 0 7 7l2-2',
 copy:'M8 8h13v13H8z M16 8V3H3v13h5', trash:'M3 6h18 M9 6V3h6v3 M5 6l1 15h12l1-15 M10 10v7 M14 10v7',
 lock:'M5 10h14v11H5z M8 10V6a4 4 0 0 1 8 0v4 M12 14v3', menu:'M4 6h16 M4 12h16 M4 18h16',
 chart:'M4 3v18h17 M8 16v-4 M13 16V8 M18 16V5', clock:'M12 7v5l3 2 M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',
 help:'M9 9a3 3 0 1 1 5 2c-2 1-2 2-2 3 M12 17h.01 M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0'
};
const icon=(name,cls='')=>`<svg class="icon ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]||paths.box}"/></svg>`;
const catalogHelpers={icon,artwork,selection:productCheckbox};
function artwork(value,large=false) {
 if(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(value||'')||/^\/api\/images\/[a-f0-9-]{36}$/.test(value||''))return `<img class="product-photo ${large?'large':''}" ${adminMediaSource(value)} alt="Фото товара" loading="lazy" decoding="async">`;
 return `<span class="photo-placeholder" aria-label="Нет фотографии">${icon('box')}</span>`;
}
async function readPhoto(file,compact=false) {
 if(!file)return '';
 if(!['image/jpeg','image/png','image/webp'].includes(file.type))throw new Error('Выберите фото JPG, PNG или WebP.');
 if(file.size>10*1024*1024)throw new Error('Исходное фото должно быть не больше 10 МБ.');
 const bitmap=await createImageBitmap(file);
 try {
  let scale=Math.min(1,(compact?1000:1200)/Math.max(bitmap.width,bitmap.height));
  const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
  const ctx=canvas.getContext('2d');ctx.fillStyle='#ffffff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
  let result=canvas.toDataURL('image/jpeg',compact?0.78:0.82);
  if(compact){let quality=0.78;while(result.length>200000){if(quality>0.5)quality-=0.1;else {scale*=0.8;canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));ctx.fillStyle='#ffffff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);}result=canvas.toDataURL('image/jpeg',quality);}}
  if(result.length>700000)throw new Error('Фото слишком большое после обработки. Выберите другое изображение.');
  return result;
 } finally {bitmap.close();}
}
const nav=[['statistics','chart','Статистика'],['products','box','Товары'],['customers','users','Клиенты'],['orders','bag','Заказы'],['finance','wallet','Операции'],['reviews','star','Отзывы'],['broadcasts','bell','Рассылки'],['referrals','gift','Реферальная программа'],['content','settings','Редактирование']];
const orderGross=order=>order.total+(order.delivery_fee||0)+(order.transfer_fee||0);
const orderPayable=order=>orderGross(order)-(order.balance_spent||0);
const orderPayment=order=>order.payment_method==='transfer'?'Перевод':'Наличные';
function orderTelegramContact(order,withAvatar=false) {
 const username=String(order.username||'').trim().replace(/^@/,'');
 const hasUsername=/^[A-Za-z0-9_]{1,32}$/.test(username);
 const person=`${withAvatar?`<span class="avatar" aria-hidden="true">${e(order.customer_name[0])}</span>`:''}
  <span class="order-contact-details"><strong>${e(order.customer_name)}</strong>
   ${hasUsername?`<small class="order-contact-username">@${username}</small>`:''}
  </span>`;
 const classes=withAvatar?'order-contact order-contact-card':'order-contact';
 return hasUsername
  ? `<a class="${classes}" href="https://t.me/${username}" target="_blank" rel="noopener noreferrer" data-telegram-contact>${person}</a>`
  : `<div class="${classes}">${person}</div>`;
}
const statusLabels={new:'Новый',accepted:'В работе',completed:'Выполнен',cancelled:'Отменён',pending:'На модерации',published:'Опубликован',hidden:'Скрыт'};
let state={user:null,data:null,page:'products',query:'',filter:'all',category:'all',pageNumber:1,selected:new Set(),customerSelected:new Set(),customerMinSpent:0,customerMinOrders:0,productSort:'manual'};
const mobileCatalog={search:'',tab:'options',photo:0};
function pageFromHash(){
 const page=location.hash.slice(1);
 if(page.startsWith('content?'))return 'content';
 if(embeddedAdmin&&page.startsWith('products?'))return 'products';
 return page;
}
let previousFocus=null;
let productCard=null;
let lastRenderedPage=null;
let requestedFilter=null;
const supportsOrderPush = !embeddedAdmin && window.isSecureContext && 'serviceWorker' in navigator &&
 'PushManager' in window && 'Notification' in window;
let orderPushSetup, orderPushDevice, orderPushOwner, orderPushSaving, orderPushPrompted;

async function enableOrderPush(userGesture=false) {
 const owner=state.user;
 if(!supportsOrderPush || !owner || Notification.permission==='denied' || orderPushSaving || orderPushOwner===owner)return;
 orderPushSetup ??= Promise.all([
  navigator.serviceWorker.register('/order-push-worker.js').then(()=>navigator.serviceWorker.ready),
  api('/order-push')
 ]).then(([registration,{publicKey}])=>{
  const applicationServerKey=Uint8Array.from(atob(publicKey.replace(/-/g,'+').replace(/_/g,'/')),char=>char.charCodeAt(0));
  orderPushDevice={registration,options:{applicationServerKey,userVisibleOnly:true}};
  return orderPushDevice;
 }).catch(()=>{orderPushSetup=null;});
 if(Notification.permission==='default') {
  if(!userGesture || orderPushPrompted)return;
  orderPushPrompted=true;
 }
 orderPushSaving=true;
 try {
  if(!orderPushDevice && Notification.permission==='default' && await Notification.requestPermission()!=='granted')return;
  const device=orderPushDevice || await orderPushSetup;
  if(!device || state.user!==owner)return;
  const subscription=await device.registration.pushManager.subscribe(device.options);
  if(state.user!==owner)return;
  await api('/order-push',{method:'POST',body:subscription.toJSON()});
  orderPushOwner=owner;
 } catch {
  // A dismissed permission or a temporary delivery service failure leaves the admin usable.
 } finally {orderPushSaving=false;}
}

async function api(path,options={}) {
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20000);
 const session=embeddedSession;
 const login=embeddedAdmin&&['/auth/login','/admin-miniapp/telegram-login'].includes(path);
 const route=login&&path==='/auth/login'?'/admin-miniapp/login':path;
 try {
  const res=await fetch('/api'+route,{...options,...(embeddedAdmin?{credentials:'omit'}:{}),signal:controller.signal,
   headers:{'Content-Type':'application/json',...(!login&&session?{Authorization:'Bearer '+session}:{}),...(state.user?{'X-CSRF-Token':state.user.csrf}:{}),...options.headers},
   body:options.body?JSON.stringify(options.body):undefined});
  const text=await res.text();let data;
  try {data=JSON.parse(text);}catch {throw new Error(`Сервер вернул ошибку HTTP ${res.status}. Повторите запрос.`);}
  if(!res.ok) {
   if(res.status===401&&!login&&session===embeddedSession){
    if(embeddedAdmin)setEmbeddedSession('');
    if(state.user){state.user=null;state.data=null;closeModal();renderLogin();}
   }
   const error=new Error(data.error||`Ошибка HTTP ${res.status}`);error.status=res.status;throw error;
  }
  if(login){
   setEmbeddedSession(data.session,path!=='/admin-miniapp/telegram-login');
   return {username:data.username,csrf:data.csrf};
  }
  return data;
 } catch(error) {
  if(error.name==='AbortError')throw new Error('Ответ сервера не получен за 20 секунд. Проверьте соединение и повторите сохранение.');
  if(error instanceof TypeError)throw new Error('Нет соединения с сервером. Проверьте интернет и повторите запрос.');
  throw error;
 } finally {clearTimeout(timer);}
}
function toast(text,error=false) {
 const node=document.createElement('div');node.className=`toast ${error?'error':''}`;node.innerHTML=icon(error?'close':'check')+`<span>${e(text)}</span>`;$('#toasts').append(node);while($('#toasts').children.length>3)$('#toasts').firstElementChild.remove();setTimeout(()=>node.remove(),4500);
}
async function refresh(){state.data=await api('/bootstrap');renderShell();}

let orderAlertOwner, lastAlertedOrderId=0, checkingOrderAlerts=false;
const newOrderIds=orders=>orders.filter(order=>order.status==='new').map(order=>order.id);

function showOrderCount(count){
 const bell=$('[data-action="notifications"]');
 if(!bell)return;
 bell.title=`Новые заказы: ${count}`;
 $('i',bell).hidden=count===0;
 const counter=$('.sidebar a[href="#orders"] b');
 counter.textContent=count;
 counter.hidden=count===0;
}

function canRefreshOrders(){
 return state.page==='orders' && !document.body.matches('.modal-open,.nav-open') &&
  !$('#main-content')?.contains(document.activeElement);
}

async function syncOrderAlerts(){
 if(checkingOrderAlerts||document.hidden||!state.user||!state.data)return;
 checkingOrderAlerts=true;
 const owner=state.user, snapshot=state.data;
 try{
  const {ids}=await api('/order-alerts');
  if(state.user!==owner||state.data!==snapshot)return;
  showOrderCount(ids.length);
  const latest=ids[0]??0;
  if(latest>lastAlertedOrderId){
   const incoming=ids.filter(id=>id>lastAlertedOrderId).length;
   lastAlertedOrderId=latest;
   toast(incoming===1?`Новый заказ #${String(latest).padStart(4,'0')}`:`Новых заказов: ${incoming}`);
  }
  if(!canRefreshOrders())return;
  const current=new Set(newOrderIds(snapshot.orders));
  if(ids.length===current.size&&ids.every(id=>current.has(id)))return;
  const data=await api('/bootstrap');
  if(state.user!==owner||state.data!==snapshot||!canRefreshOrders())return;
  state.data=data;
  showOrderCount(newOrderIds(data.orders).length);
  renderMain();
 }catch{
  // The next check retries a temporary connection failure.
 }finally{checkingOrderAlerts=false;}
}

const badge=(status)=>`<span class="badge ${e(status)}"><i></i>${e(statusLabels[status]||status)}</span>`;
const empty=(text='Ничего не найдено',detail='Попробуйте изменить запрос или фильтры',action='')=>`<div class="empty">${icon('search')}<h3>${e(text)}</h3><p>${e(detail)}</p>${action}</div>`;
const button=(action,label,ico='plus',cls='primary',extra='')=>`<button class="button ${cls}" data-action="${action}" ${extra}>${icon(ico)}<span>${label}</span></button>`;
function renderLogin(error='') {
 $('#app').innerHTML=`<main class="login-layout"><section class="login-form-side"><div class="login-form-wrap"><div class="login-icon">${icon('lock')}</div><h1>Вход в панель</h1><form id="login-form"><label>Логин<input name="username" placeholder="Введите логин" autocomplete="username" required maxlength="80"></label><label>Пароль<div class="password-input"><input name="password" type="password" placeholder="Введите пароль" autocomplete="current-password" required maxlength="1024"><button type="button" class="icon-button" data-action="toggle-password" aria-label="Показать пароль">${icon('eye')}</button></div></label><div class="form-error" role="alert">${e(error)}</div><button type="submit" class="button primary login-submit">Войти в аккаунт ${icon('arrow')}</button></form><p class="login-note">Учётную запись выдаёт владелец магазина.</p></div></section></main>`;
}
function renderShell(){
 setNavigation(false);
 void enableOrderPush();
 const d=state.data;
 const pending=newOrderIds(d.orders);
 if(orderAlertOwner!==state.user){
  orderAlertOwner=state.user;
  lastAlertedOrderId=d.orders.reduce((latest,order)=>Math.max(latest,order.id),0);
 }
 $('#app').innerHTML=`<div class="app-layout"><div class="sidebar-backdrop" data-action="close-nav"></div><aside class="sidebar" id="admin-sidebar"><div class="brand inventory-brand">${icon('box')}<span>Учет товара</span><button type="button" class="icon-button sidebar-close" data-action="close-nav" aria-label="Закрыть меню">${icon('close')}</button></div><button class="button primary create-document" data-action="create-document">${icon('plus')}Создать документ</button><div class="store-card"><span class="store-avatar">${icon('bag')}</span><div><strong>${e(d.shop.name||'Магазин')}</strong><small><span class="small-dot"></span> Управление магазином</small></div></div><nav aria-label="Главное меню"><div class="nav-heading">Разделы</div>${nav.map(([key,ico,label],i)=>`${key==='referrals'?'<div class="nav-heading growth-label">Настройки</div>':''}<a href="#${key}" class="nav-item ${state.page===key?'active':''}" ${state.page===key?'aria-current="page"':''}>${icon(ico)}<span>${label}</span>${key==='orders'?'<b aria-hidden="true" hidden></b>':''}${key==='reviews'&&d.reviews.some(r=>r.status==='pending')?'<i class="nav-dot"></i>':''}</a>`).join('')}</nav><div class="sidebar-bottom"><button class="account" data-action="account"><span class="avatar admin-avatar">А</span><span><strong>${e(state.user.username)}</strong><small>Администратор</small></span>${icon('down')}</button></div></aside><div class="workspace"><header class="topbar"><div class="breadcrumb"><button class="icon-button mobile-menu" data-action="open-nav" aria-label="Открыть меню" aria-controls="admin-sidebar" aria-expanded="false">${icon('menu')}</button><span class="header-section">${e(nav.find(n=>n[0]===state.page)?.[2]||'Настройки')}</span></div><div class="topbar-actions"><button class="icon-button notification" data-action="notifications" aria-label="Новые заказы">${icon('bell')}<i aria-hidden="true" hidden></i></button><span class="topbar-divider"></span><button class="avatar small-avatar" data-action="account" aria-label="Аккаунт администратора">${icon('users')}</button><button class="header-account" data-action="account">Администратор ${icon('down')}</button></div></header><main id="main-content" tabindex="-1"></main></div></div>`;
 if(embeddedAdmin)$('#app .workspace').insertAdjacentHTML('beforeend',embeddedNav());
 showOrderCount(pending.length);
 renderMain();
 if(state.page==='orders')void syncOrderAlerts();
}
function embeddedNav(){
 const link=(key,label,glyph)=>`<a href="#${key}" ${state.page===key?'aria-current="page"':''}>${icon(glyph)}<span>${label}</span></a>`;
 return `<nav class="tg-admin-nav" aria-label="Быстрые разделы">
  ${link('statistics','Аналитика','chart')}${link('products','Товары','box')}
  <button type="button" class="tg-admin-create" data-action="create-document" aria-label="Создать" aria-haspopup="dialog">${icon('plus')}</button>
  ${link('orders','Заказы','bag')}
  <button type="button" data-action="open-nav" aria-controls="admin-sidebar" aria-expanded="false">${icon('more')}<span>Ещё</span></button>
 </nav>`;
}
function pageHeading(title,actions='') {return `<div class="page-heading"><h1>${e(title)}</h1><div class="heading-actions">${actions}</div></div>`;}
function metric(label,value,ico,note,cls='') {return `<div class="metric ${cls}"><div class="metric-top"><span>${label}</span><span class="metric-icon">${icon(ico)}</span></div><div class="metric-value">${value}</div><div class="metric-note">${note}</div></div>`;}
function search(placeholder){return `<div class="search-field">${icon('search')}<input id="table-search" type="search" value="${e(state.query)}" placeholder="${placeholder}" aria-label="${placeholder}"><kbd>/</kbd></div>`;}
function tabs(options){return `<div class="tabs" role="group" aria-label="Фильтры">${options.map(([key,label,count])=>`<button class="tab ${state.filter===key?'active':''}" data-action="filter" data-value="${key}">${label}${count!==undefined?`<span>${count}</span>`:''}</button>`).join('')}</div>`;}
function filtered(rows,fields){const q=state.query.toLocaleLowerCase();return rows.filter(r=>!q||fields.some(f=>String(r[f]).toLocaleLowerCase().includes(q)));}
function paginate(rows,unit='записей',size=10) {
 const total=Math.max(1,Math.ceil(rows.length/size));state.pageNumber=Math.min(state.pageNumber,total);
 return {rows:rows.slice((state.pageNumber-1)*size,state.pageNumber*size),footer:`<div class="table-footer"><span>${rows.length?`${(state.pageNumber-1)*size+1}–${Math.min(state.pageNumber*size,rows.length)} из ${rows.length}`:'0'} ${unit}</span><div class="pagination"><button class="icon-button" data-action="page-prev" ${state.pageNumber<=1?'disabled':''} aria-label="Предыдущая страница">${icon('chevron','rotate')}</button>${Array.from(new Set([1,...Array.from({length:5},(_,i)=>state.pageNumber+i-2).filter(n=>n>=1&&n<=total),total])).sort((a,b)=>a-b).map((n,i,list)=>`${i&&n-list[i-1]>1?'<span class="pagination-gap">…</span>':''}<button class="page-button ${state.pageNumber===n?'active':''}" data-action="page" data-value="${n}" ${state.pageNumber===n?'aria-current="page"':''}>${n}</button>`).join('')}<button class="icon-button" data-action="page-next" ${state.pageNumber>=total?'disabled':''} aria-label="Следующая страница">${icon('chevron')}</button></div></div>`};
}
function renderMain(){
 const renderers={statistics:renderStatistics,products:renderProducts,customers:renderCustomers,orders:renderOrders,finance:renderFinance,reviews:renderReviews,broadcasts:renderBroadcasts,referrals:renderReferrals,content:renderContent};
 const catalog=state.page==='products'&&embeddedPhone?.matches;
 const route=catalogRoute(location.hash);
 const main=$('#main-content');
 main.dataset.page=state.page;
 main.innerHTML=catalog&&!route.table?renderCatalog(state.data,route,{...mobileCatalog,filter:state.filter,sort:state.productSort},catalogHelpers,
  {sort:productSortButton(),actions:productActionsButton()}):(renderers[state.page]||renderProducts)();
 if(state.page==='products')updateProductSelection();
 if(state.page==='customers')updateMobileCustomerSelection();
 if(state.page==='broadcasts')void loadBroadcasts();
 if(catalog&&route.table)main.insertAdjacentHTML('afterbegin','<div class="tg-catalog-return"><a class="tg-catalog-back" href="#products">'+icon('back')+'К категориям</a></div>');
 $('#main-content').classList.toggle('page-arrival',lastRenderedPage!==state.page);lastRenderedPage=state.page;
}
function customerTotals(customers){
 return {
  buyers:customers.filter(customer=>customer.spent>0).length,
  spent:customers.reduce((sum,customer)=>sum+customer.spent,0)
 };
}
function customerMetrics(){
 const customers=state.data.customers;
 const {buyers,spent}=customerTotals(customers);
 return `<section class="statistics-group"><h2>Клиенты</h2><section class="metrics-grid">${metric('Клиентов',customers.length,'users','В базе магазина')}${metric('Совершили покупки',buyers,'bag','Есть выполненные заказы')}${metric('Покупки клиентов',money(spent),'wallet','За всё время')}</section></section>`;
}
function referralMetrics(refs){
 return `<section class="statistics-group referral-summary" aria-label="Сводка по рекомендациям">
  <div class="metrics-grid">
   ${metric('Приглашено клиентов',refs.length,'users','По реферальным кодам')}
   ${metric('Подтверждено покупок',refs.filter(r=>r.rewarded).length,'check','Первые выполненные заказы')}
   ${metric('Начислено',money(refs.reduce((sum,row)=>sum+row.reward_amount,0)),'gift','Бонусные рубли за рекомендации')}
  </div>
 </section>`;
}
function renderStatistics(){
 const d=state.data,period=state.statisticsPeriod||'month';
 const today=reportToday(),month=state.statisticsMonth||today.slice(0,7),day=state.statisticsDate||today;
 const report=inventoryReport(d,period,period==='month'?month+'-01':day);
 const {revenue,cost,profit,average}=report.metrics;
 const {quantity:stockQuantity,retail:stockRetail,cost:stockCost,missingCost}=report.warehouse;
 const topProducts=d.products.filter(p=>p.views>0).sort((a,b)=>b.views-a.views||a.id-b.id).slice(0,10);
 const measures=[['revenue','Выручка',revenue],['cost','Себестоимость продаж',cost],['profit','Прибыль',profit],['average','Средний чек',average]];
 const selected=state.statisticsMeasure||'revenue';
 const values=report.buckets.map(bucket=>bucket[selected]);
 const periodControls=`<div class="report-periods" role="group" aria-label="Период отчёта">${Object.entries(periods).map(([key,label])=>`<button type="button" data-action="statistics-period" data-value="${key}" aria-pressed="${key===period}">${label}</button>`).join('')}</div>`;
 const periodDate=period==='month'
  ? `<span class="sr-only">Месяц статистики</span><input id="statistics-month" type="month" value="${month}">`
  : `<span class="sr-only">Дата статистики</span><input id="statistics-date" type="date" value="${day}">`;
 return pageHeading('Статистика')+`<div class="statistics-sections"><section class="statistics-group revenue-statistics"><div class="statistics-heading"><h2>Показатели за <label class="statistics-period">${periodDate}</label> <span class="statistics-scope">по всем товарам магазина</span></h2></div>${periodControls}<div class="revenue-cards">${measures.map(([key,label,value])=>`<button type="button" class="revenue-card ${selected===key?'active':''}" data-action="statistics-measure" data-value="${key}" aria-pressed="${selected===key}"><strong>${money(value)}</strong><span>${label}</span></button>`).join('')}</div>${statisticsChart(values,report.labels,Boolean(embeddedPhone?.matches))}<p class="statistics-note">За выбранный период. Себестоимость ручных продаж без состава товаров неизвестна и не учитывается в прибыли.</p></section><section class="statistics-group"><h2>Заказы</h2><div class="metrics-grid">${metric('Новые заказы',d.orders.filter(o=>o.status==='new').length,'bag','Ожидают обработки')}${metric('В работе',d.orders.filter(o=>o.status==='accepted').length,'clock','Готовятся к выдаче')}${metric('Выполнено',report.orders.completed,'check','Переданы клиентам')}${metric('Отменено',d.orders.filter(o=>o.status==='cancelled').length,'close','Отменённые заказы')}</div></section><div class="statistics-bottom"><section class="statistics-group top-products-statistics"><h2>Топ-10 товаров по просмотрам</h2><p class="statistics-note">За всё время · открытия карточек товаров</p><div class="panel">${topProducts.length?`<div class="table-scroll"><table class="top-products-table"><thead><tr><th scope="col">№</th><th scope="col">Товар</th><th scope="col">Просмотры</th></tr></thead><tbody>${topProducts.map((p,i)=>`<tr><td>${i+1}</td><td><strong>${e(p.name)}</strong><small class="cell-note">${e(p.category)}</small></td><td>${p.views.toLocaleString('ru-RU')}</td></tr>`).join('')}</tbody></table></div>`:empty('Просмотров пока нет','')}</div></section><section class="statistics-group warehouse-statistics"><h2>Оценка склада</h2>${missingCost?`<div class="notice warehouse-warning" role="status">${icon('box')}<span><strong>Не указана закупочная цена</strong><br>Товаров с остатком и нулевой себестоимостью: ${missingCost}. Их стоимость по себестоимости не включена в оценку.</span></div>`:''}<div class="metrics-grid warehouse-quantity">${metric('Количество товара',stockQuantity.toLocaleString('ru-RU')+' ед.','box','Все остатки, включая архив')}</div><div class="metrics-grid warehouse-values">${metric('Стоимость в розничных ценах',money(stockRetail),'wallet','Остаток × цена продажи')}${metric('Стоимость по себестоимости',money(stockCost),'box','Остаток × закупочная цена')}</div></section></div></div>`;
}
function productCheckbox(p) {
 return `<input type="checkbox" data-select="${p.id}" aria-label="Выбрать ${e(p.name)}" ${state.selected.has(p.id)?'checked':''}>`;
}
function productActionsButton() {
 return `<button type="button" class="button secondary catalog-actions-button" data-action="product-actions" aria-haspopup="dialog">
  Действия<span class="catalog-selection-count" hidden></span>${icon('down')}</button>`;
}
function productSortButton(){
 const mode=catalogSortModes.find(item=>item.id===state.productSort)??catalogSortModes[0];
 return `<button type="button" class="button secondary catalog-sort-button" data-action="product-sort-menu"
  aria-haspopup="dialog" title="${e(mode.label)}"><span>Сортировка</span>${icon('down')}</button>`;
}
function productStatusFilter() {
 const options=[['all','Товары в работе'],['low','Заканчиваются'],['out','Нет в наличии'],['archived','Архив']];
 return `<div class="catalog-status-filter"><select id="product-status-filter" aria-label="Статус товаров">${options
  .map(([key,label])=>`<option value="${key}" ${state.filter===key?'selected':''}>${label}</option>`).join('')}</select>${icon('down')}</div>`;
}
function setProductStatus(value){
 state.filter=value;
 state.selected.clear();
 state.pageNumber=1;
 renderMain();
}
function updateProductSelection(){
 const inputs=$$('[data-select]');
 const all=$('#select-all'),count=$('.catalog-selection-count');
 if(all){
  const checked=inputs.filter(input=>input.checked).length;
  all.checked=inputs.length>0&&checked===inputs.length;
  all.indeterminate=checked>0&&checked<inputs.length;
 }
 if(count){
  count.hidden=state.selected.size===0;
  count.textContent=state.selected.size;
 }
}
function cashbackLabel(product) {
 const loyalty=state.data.loyalty||loyaltyDefaults;
 return money(orderCashback(loyalty,product.price,[{quantity:1,cashback_points:product.cashback_points??0}]));
}
function productSortModal(){
 const route=catalogRoute(location.hash);
 const category=embeddedPhone?.matches&&!route.table?route.category:state.category==='all'?null:state.category;
 const products=state.data.products.filter(p=>(category===null||p.category===category)&&
  (state.filter==='archived'?!p.active:p.active)&&
  (state.filter==='low'?p.stock>0&&p.stock<10:state.filter==='out'?p.stock===0:true));
 openModal('Сортировка товаров','',`<div class="catalog-sort-options" role="group" aria-label="Порядок списка">${catalogSortModes.map(({id,label})=>
  `<button type="button" class="button ${state.productSort===id?'primary':'secondary'}" data-action="product-sort" data-value="${id}"
   aria-pressed="${state.productSort===id}">${label}${state.productSort===id?icon('check'):''}</button>`).join('')}</div>
  ${products.length?`<form id="product-sort-form">
    <h3>Ручная позиция товара</h3>
    <label>Товар<select name="product_id">${products.map(p=>`<option value="${p.id}" data-sort-order="${p.sort_order}">${e(p.name)}</option>`).join('')}</select></label>
    <label>Позиция в каталоге<input name="sort_order" type="number" min="0" max="1000000" step="1" value="${products[0].sort_order}" required aria-describedby="catalog-position-hint"></label>
    <p class="field-hint" id="catalog-position-hint">Чем меньше число, тем выше товар в ручном порядке.</p>
    ${formActions('Сохранить порядок')}
  </form>`:''}`);
}
function showSortedProducts(){
 const route=catalogRoute(location.hash);
 if(embeddedPhone?.matches&&!route.table&&!route.all&&route.category===null&&
    !mobileCatalog.search.trim()&&state.filter!=='archived'&&state.data.products.some(product=>product.active)){
  location.hash=catalogHref({all:true});
  return;
 }
 renderMain();
 $('.catalog-sort-button')?.focus({preventScroll:true});
}
function renderProductRow(p) {
 return `<tr data-product-row="${p.id}" class="catalog-table-row">
  <td class="check-cell">${productCheckbox(p)}</td>
  <td class="photo-cell record-photo"><span class="product-art product-image">${artwork(p.image)}</span></td>
  <td class="record-name"><button class="product-cell" data-action="open-product" data-id="${p.id}" aria-haspopup="dialog">
   <span><strong>${e(p.name)}</strong><small>${e(p.category)}${!p.active?' · В архиве':!p.visible?' · Скрыт':''}</small></span></button></td>
  <td data-label="Кэшбек">${cashbackLabel(p)}</td>
  <td data-label="Цена"><strong class="price">${money(p.price)}</strong></td>
  <td data-label="Закупочная цена">${money(p.cost)}</td>
  <td data-label="Количество"><div class="stock-value ${p.stock===0?'zero':p.stock<10?'low':''}"><i></i>${p.stock} <span>шт.</span></div></td>
  <td data-label="Вложения">${money(p.stock*p.cost)}</td>
  <td data-label="Отзывы"><span class="product-rating"><span>★</span> ${p.review_count?Number(p.rating).toFixed(1):'—'} <small>(${p.review_count||0})</small></span></td>
 </tr>`;
}
function renderProducts(){
 const d=state.data;
 const all=d.products.filter(p=>state.filter==='archived'?!p.active:p.active);
 const categories=d.categories||[...new Set(all.map(p=>p.category))];
 const rows=filtered(all,['name','category','sku']).filter(p=>
  (state.category==='all'||p.category===state.category)&&
  (state.filter==='low'?p.stock>0&&p.stock<10:state.filter==='out'?p.stock===0:true));
 sortCatalogProducts(rows,state.productSort);
 const pag=paginate(rows,'товаров',30);
 return pageHeading('Товары',button('export','Экспорт','download','secondary')+button('add-product','Добавить товар'))+`
 <section class="panel catalog-panel">
  <div class="panel-tabs-row"><div class="tabs category-tabs" role="group" aria-label="Категории товаров">
   <button class="tab ${state.category==='all'?'active':''}" data-action="product-category" data-value="all">Все <span>${all.length}</span></button>
   ${categories.map(c=>`<button class="tab ${state.category===c?'active':''}" data-action="product-category" data-value="${e(c)}">${e(c)} <span>${all.filter(p=>p.category===c).length}</span></button>`).join('')}
   <button class="icon-button" data-action="manage-categories" aria-label="Управление категориями">${icon('settings')}</button>
   <button class="category-add icon-button" data-action="add-category" aria-label="Добавить категорию">${icon('plus')}</button>
  </div></div>
  <div class="toolbar catalog-toolbar">${productSortButton()}${search('Поиск по товарам…')}<div class="toolbar-right catalog-toolbar-controls">${productStatusFilter()}${productActionsButton()}</div></div>
  <div class="table-scroll"><table class="products-table mobile-records">
   <thead><tr>
    <th class="check-cell" data-mobile-label="Выбрать все"><input type="checkbox" id="select-all" ${pag.rows.length?'':'disabled'} aria-label="Выбрать товары на странице"></th>
    <th>Фото</th><th>Название</th><th>Кэшбек</th><th>Цена</th>
    <th>Закупочная цена</th><th>Количество</th><th>Вложения</th><th>Отзывы</th>
   </tr></thead>
   <tbody>${pag.rows.map(renderProductRow).join('')}</tbody></table>
   ${rows.length?'':all.length?empty():empty('Товаров пока нет','',button('add-product','Добавить первый товар'))}</div>${pag.footer}
 </section>`;
}
function customerRows(){return filtered(state.data.customers,['name','phone','id','username','city','telegram_id']).filter(c=>(state.filter==='all'||(c.banned?'banned':c.status)===state.filter)&&c.spent>=state.customerMinSpent&&c.orders_count>=state.customerMinOrders);}
const customerStatuses=[['all','Все клиенты'],['active','Активные'],['pending','В ожидании'],['banned','Заблокированные']];
function customerSelection(customer){
 return `<input type="checkbox" data-customer-select="${customer.id}" aria-label="Выбрать клиента ${e(customer.name)}" ${state.customerSelected.has(customer.id)?'checked':''}>`;
}
function mobileCustomerCard(customer){
 const id=customer.id;
 return `<li class="tg-customer-card">
  <label class="tg-select-row">${customerSelection(customer)}<span class="tg-catalog-check" aria-hidden="true">${icon('check')}</span></label>
  <button type="button" class="tg-customer-open" data-action="customer-detail" data-id="${id}" aria-haspopup="dialog">
   <span class="avatar" aria-hidden="true">${e(customer.name[0])}</span>
   <span class="tg-customer-name">
    <strong>${e(customer.name)}</strong>
    <small>ID ${String(id).padStart(5,'0')}</small>
   </span>
   ${icon('chevron')}
  </button>
  <div class="tg-customer-meta">
   ${customerBadge(customer)}
   <button type="button" class="tg-customer-balance" data-action="customer-balance" data-id="${id}" aria-label="Изменить баланс клиента ${e(customer.name)}">
    <small>Баланс</small><strong>${money(customer.balance??0)}</strong>
   </button>
  </div>
 </li>`;
}
const customerImportButton=()=>'<button type="button" class="button secondary" data-action="import-customers">Импорт</button>';
function renderMobileCustomers(customers,{rows,footer}){
 const {buyers,spent}=customerTotals(customers);
 const hasResults=rows.length>0;
 const hasFilters=state.filter!=='all'||state.customerMinSpent||state.customerMinOrders;
 return `<section class="tg-customers">
  <header class="tg-customers-heading">
   <h1>Клиенты</h1>
   <div>
    <button type="button" class="button secondary" data-action="export" aria-label="Экспорт клиентов">${icon('download')}</button>
    ${customerImportButton()}
    ${button('add-customer','Добавить','plus','primary','aria-label="Добавить клиента"')}
   </div>
  </header>
  <dl class="tg-customer-totals" aria-label="Сводка по клиентам">
   <div><dt>Всего</dt><dd>${customers.length}</dd></div>
   <div><dt>С покупками</dt><dd>${buyers}</dd></div>
   <div class="tg-customer-spent"><dt>Покупки за всё время</dt><dd>${money(spent)}</dd></div>
  </dl>
  <div class="tg-customers-toolbar">
   <div class="tg-catalog-search">${icon('search')}<input id="table-search" type="search" value="${e(state.query)}" placeholder="Поиск клиентов" aria-label="Поиск по имени, телефону или ID"></div>
   ${button('customer-filters','Фильтры'+(hasFilters?' •':''),'filter','secondary')}
  </div>
  ${hasResults||state.customerSelected.size?`<div class="tg-customers-selection">
   ${hasResults?`<label class="tg-select-all"><input id="select-all-customers" type="checkbox" aria-label="Выбрать клиентов на странице"><span class="tg-catalog-check" aria-hidden="true">${icon('check')}</span>Выбрать всех</label>`:''}
   <button type="button" class="button secondary danger tg-delete-customers" data-action="delete-selected-customers" hidden>${icon('trash')}<span></span></button>
  </div>`:''}
  ${hasResults?`<ul class="tg-customer-list" aria-label="Список клиентов">${rows.map(mobileCustomerCard).join('')}</ul>
  ${footer}`:customers.length?empty('Клиенты не найдены','Проверьте запрос или фильтры.'):empty('Клиентов пока нет','')}
 </section>`;
}
function updateMobileCustomerSelection(){
 const remove=$('.tg-delete-customers');
 if(!remove)return;
 const all=$('.tg-customers #select-all-customers');
 if(all){
  const inputs=$$('[data-customer-select]');
  const checked=inputs.filter(input=>input.checked).length;
  all.checked=checked===inputs.length;
  all.indeterminate=checked>0&&checked<inputs.length;
 }
 const count=state.customerSelected.size;
 remove.hidden=count===0;
 $('span',remove).textContent=`Удалить (${count})`;
}
function renderCustomers(){
 const all=state.data.customers,rows=customerRows(),pag=paginate(rows,'клиентов');
 if(embeddedPhone?.matches)return renderMobileCustomers(all,pag);
 return customerMetrics()+pageHeading('Клиенты',button('export','Экспорт','download','secondary')+customerImportButton()+button('add-customer','Добавить клиента','plus'))+`<section class="panel customers-panel"><div class="toolbar">${search('Поиск по имени, телефону или ID…')}<div class="toolbar-right"><label class="select-wrap"><select id="customer-status-filter" aria-label="Статус клиентов">${customerStatuses.map(([v,l])=>`<option value="${v}" ${state.filter===v?'selected':''}>${l}</option>`).join('')}</select>${icon('down')}</label>${button('customer-filters','Фильтры'+(state.customerMinSpent||state.customerMinOrders?' •':''),'filter','secondary')}${state.customerSelected.size?button('delete-selected-customers',`Удалить (${state.customerSelected.size})`,'trash','secondary danger'):''}</div></div><div class="table-scroll"><table class="customers-table mobile-records"><thead><tr><th class="check-cell" data-mobile-label="Выбрать всех"><input id="select-all-customers" type="checkbox" aria-label="Выбрать клиентов на странице" ${pag.rows.length?'':'disabled'} ${pag.rows.length&&pag.rows.every(c=>state.customerSelected.has(c.id))?'checked':''}></th><th>Клиент</th><th>Телефон</th><th>Баланс</th><th>Сумма заказов</th><th>Количество<br>заказов</th><th>Последний заказ</th><th>Статус</th><th>Действия</th></tr></thead><tbody>${pag.rows.map(c=>`<tr><td class="check-cell">${customerSelection(c)}</td><td class="record-name"><button class="person-cell" data-action="customer-detail" data-id="${c.id}"><span class="avatar color-${c.id%4}">${e(c.name[0])}</span><span><strong>${e(c.name)}</strong><small>ID: ${String(c.id).padStart(5,'0')}</small></span></button></td><td data-label="Телефон">${e(c.phone||'—')}</td><td data-label="Баланс"><button class="text-button dark" data-action="customer-balance" data-id="${c.id}" aria-label="Изменить баланс клиента ${e(c.name)}">${money(c.balance??0)}</button></td><td data-label="Сумма заказов">${money(c.order_total)}</td><td data-label="Заказов">${c.orders_count}</td><td data-label="Последний заказ">${c.last_order?dateTime(c.last_order):'—'}</td><td data-label="Статус">${customerBadge(c)}</td><td class="row-actions"><button class="icon-button row-edit" data-action="edit-customer" data-id="${c.id}" aria-label="Редактировать клиента ${e(c.name)}">${icon('edit')}</button><button class="icon-button row-delete" data-action="delete-customer" data-id="${c.id}" aria-label="Удалить клиента ${e(c.name)}">${icon('trash')}</button><button class="icon-button customer-open" data-action="customer-detail" data-id="${c.id}" aria-label="Открыть клиента">${icon('chevron')}</button></td></tr>`).join('')}</tbody></table>${rows.length?'':all.length?empty():empty('Клиентов пока нет','Добавьте первого клиента.',button('add-customer','Добавить первого клиента'))}</div>${pag.footer}</section>`;
}
function orderDecisionButtons(order,declineLabel='Отклонить',declineStyle='secondary danger'){
 const {id,status}=order;
 if(status==='accepted')return `<button type="button" class="button secondary order-accept-button order-complete-button" data-action="complete-order" data-id="${id}">${icon('check')}Выполнен</button>`;
 if(status!=='new')return '';
 return `<button type="button" class="button secondary order-accept-button" data-action="accept-order" data-id="${id}">${icon('check')}Принять</button>
 <button type="button" class="button ${declineStyle} order-decline-button" data-action="decline-order" data-id="${id}" aria-haspopup="dialog">${icon('close')}${declineLabel}</button>`;
}
function orderControls(order){
 const isNew=order.status==='new';
 return `<td class="order-controls${isNew?' order-controls-new':''}">
  ${orderDecisionButtons(order)}
  <button type="button" class="icon-button order-open-button" data-action="order-detail" data-id="${order.id}" aria-label="Открыть заказ">${isNew?'':'<span class="mobile-record-action">Открыть</span>'}${icon('chevron')}</button>
 </td>`;
}
function orderDetailActions(order){
 const actions=orderDecisionButtons(order,'Отменить','danger-solid');
 return actions?`<div class="order-controls order-detail-actions">${actions}</div>`:'';
}
function mobileOrderCard(order){
 const id=order.id;
 const reference=String(id).padStart(4,'0');
 return `<article class="tg-order-card">
  <header>
   <div class="order-detail-header">
    <button type="button" class="tg-order-reference" data-action="order-detail" data-id="${id}" aria-haspopup="dialog">Заказ #${reference}${icon('chevron')}</button>
    <span class="order-delivery-tag">${e(order.delivery)}</span>
   </div>
   <div class="order-detail-header">
    <span>${icon('calendar')}${date(order.created_at)}</span>
    ${badge(order.status)}
   </div>
  </header>
  ${orderTelegramContact(order,true)}
  ${orderAmountDetails(order)}
  ${orderFulfillmentDetails(order)}
  ${orderDetailActions(order)}
 </article>`;
}
function renderOrders(){
 const all=state.data.orders;const rows=filtered(all,['id','customer_name','username','telegram_id','delivery']).filter(o=>state.filter==='all'||o.status===state.filter);const pag=paginate(rows,'заказов');
 const orderTabs=tabs([['all','Все',all.length],...['new','accepted','completed','cancelled'].map(status=>[status,statusLabels[status],all.filter(order=>order.status===status).length])]);
 const notifications=state.data.orderNotifications;
 const notice=notifications?.error || (!notifications?.configured && !notifications?.registrationEnabled
  ? 'Уведомления менеджеру не подключены. Заказы сохраняются здесь.'
  : '');
 const orderTelegramStatus=notice||notifications?.pending?`<section class="notice order-telegram-status">
   <p role="status" id="order-notification-feedback">${e(notice||('Уведомлений в очереди: '+notifications.pending))}</p>
   ${button('test-order-notification','Проверить Telegram','bell','secondary','type="button"')}
  </section>`:'';
 if(embeddedPhone?.matches){
  return `<section class="tg-orders">
   ${pageHeading('Заказы',button('export','Экспорт','download','secondary'))}
   ${orderTelegramStatus}
   <section class="panel orders-panel">
    <div class="panel-tabs-row">${orderTabs}</div>
    <div class="toolbar">${search('Номер заказа или клиент…')}</div>
   </section>
   <div class="tg-order-list">${pag.rows.map(mobileOrderCard).join('') || (all.length?empty():empty('Заказов пока нет',''))}</div>
   ${pag.footer}
  </section>`;
 }
 return pageHeading('Заказы',button('export','Экспорт','download','secondary'))+orderTelegramStatus+`<section class="panel orders-panel"><div class="panel-tabs-row">${orderTabs}</div><div class="toolbar">${search('Номер заказа или клиент…')}</div><div class="table-scroll"><table class="orders-table mobile-records"><thead><tr><th>Заказ</th><th>Дата встречи</th><th>Клиент</th><th>Сумма</th><th>Получение</th><th>Статус</th><th></th></tr></thead><tbody>${pag.rows.map(o=>`<tr class="${o.status==='new'?'new-order':''}"><td class="order-reference"><button class="text-button dark" data-action="order-detail" data-id="${o.id}">#${String(o.id).padStart(4,'0')}</button><small class="cell-note">${date(o.created_at)}</small></td><td class="order-meeting" data-label="Дата встречи">${e(formatMeetingDate(o.meeting_date))}</td><td class="order-buyer">${orderTelegramContact(o)}</td><td class="order-amount" data-label="Сумма"><strong>${money(orderGross(o))}</strong><small class="cell-note">${o.quantity} шт.</small>${o.delivery_fee?`<small class="cell-note">Доставка ${money(o.delivery_fee)}</small>`:''}${o.transfer_fee?`<small class="cell-note">Комиссия за перевод +${money(o.transfer_fee)}</small>`:''}${o.balance_spent?`<small class="cell-note">Рублями ${money(o.balance_spent)} · К оплате ${money(orderPayable(o))}</small>`:''}</td><td class="order-receiving" data-label="Получение">${e(o.delivery)}${o.address?`<small class="cell-note order-destination">${e(o.address)}</small>`:''}</td><td class="order-status">${badge(o.status)}</td>${orderControls(o)}</tr>`).join('')}</tbody></table>${rows.length?'':all.length?empty():empty('Заказов пока нет','')}</div>${pag.footer}</section>`;
}
function operationRows(){
 const d=state.data,linked=new Set([...d.purchases,...(d.sales||[])].filter(p=>p.transaction_id).map(p=>'t'+p.transaction_id));
 return [
  ...d.purchases.map(p=>({key:'p'+p.id,id:p.id,kind:'purchase',label:'Закупка',description:'Закупка #'+p.id,party:p.supplier,amount:p.total,status:p.posted?'Проведён':'Черновик',created_at:documentTimestamp(p),document_date:p.document_date,action:'purchase-open',source:'purchase'})),
  ...(d.sales||[]).map(p=>({key:'s'+p.id,id:p.id,kind:'sale',label:'Продажа',description:'Продажа #'+p.id,party:p.customer,amount:p.total,status:p.posted?'Проведён':'Черновик',created_at:documentTimestamp(p),document_date:p.document_date,action:'sale-open',source:'sale'})),
  ...(d.writeoffs||[]).map(p=>({key:'w'+p.id,id:p.id,kind:'writeoff',label:'Списание',description:'Списание #'+p.id,party:p.reason,amount:p.total,status:p.posted?'Проведён':'Черновик',created_at:p.created_at,action:'writeoff-open',source:'writeoff'})),
  ...d.orders.map(o=>({key:'o'+o.id,id:o.id,kind:'sale',label:'Продажа',description:'Продажа / заказ #'+o.id,party:o.customer_name,amount:orderPayable(o),status:statusLabels[o.status],created_at:o.status==='completed'?orderRevenueTimestamp(o):o.created_at,action:'order-detail',source:'order'})),
  ...d.transactions.filter(t=>!String(t.id).startsWith('o')&&!linked.has(t.id)).map(t=>({key:t.id,id:Number(String(t.id).slice(1)),kind:['Продажа','Продажи'].includes(t.category)?'sale':t.category==='Списание'?'writeoff':'other',label:t.category==='Списание'?'Списание':['Продажа','Продажи'].includes(t.category)?'Продажа':'Операция',description:t.description,party:t.category,amount:t.amount,status:'Записано',created_at:t.created_at,action:'operation-detail',source:'transaction'}))
 ].sort((a,b)=>b.created_at.localeCompare(a.created_at)||b.key.localeCompare(a.key));
}
function filteredOperations(){return filtered(operationRows(),['description','party','label','status']).filter(row=>state.filter==='all'||row.kind===state.filter);}
function renderFinance(){
 const all=operationRows(),rows=filteredOperations(),pag=paginate(rows,'операций');
 return pageHeading('Операции',button('export','Экспорт','download','secondary'))+`<section class="panel operations-panel"><div class="panel-tabs-row">${tabs([['all','Все',all.length],['purchase','Закупки'],['sale','Продажи'],['writeoff','Списания'],['other','Прочее']])}</div><div class="toolbar">${search('Номер, поставщик или клиент')}</div><div class="table-scroll"><table class="operations-table mobile-records"><thead><tr><th>Дата</th><th>Документ</th><th>Тип</th><th>Поставщик / клиент</th><th>Статус</th><th class="align-right">Сумма</th><th>Действия</th></tr></thead><tbody>${pag.rows.map(row=>`<tr data-operation="${e(row.key)}"><td data-label="Дата">${row.document_date?formatMeetingDate(row.document_date):dateTime(row.created_at)}</td><td data-label="Документ"><button class="text-button dark" data-action="${row.action}" data-id="${row.id}">${e(row.description)}</button></td><td data-label="Тип">${e(row.label)}</td><td data-label="Поставщик / клиент">${e(row.party)}</td><td data-label="Статус">${e(row.status)}</td><td class="align-right" data-label="Сумма"><strong>${money(row.amount)}</strong></td><td class="row-actions"><button class="icon-button" data-action="edit-operation" data-kind="${row.source}" data-id="${row.id}" aria-label="Изменить ${e(row.description)}">${icon('edit')}</button><button class="icon-button danger" data-action="delete-operation" data-kind="${row.source}" data-id="${row.id}" aria-label="Удалить ${e(row.description)}">${icon('trash')}</button></td></tr>`).join('')}</tbody></table>${rows.length?'':all.length?empty():empty('Операций пока нет','Создайте документ через «+», чтобы добавить операцию.')}</div>${rows.length?pag.footer:''}</section>`;
}
function operationModal(id){const t=state.data.transactions.find(row=>row.id==='t'+id);if(!t)return;openModal(t.description,'Запись операции',`<div class="detail-section"><p>${dateTime(t.created_at)}</p><p>${e(t.category)}</p><p>${t.type==='income'?'Поступление':'Расход'}: <strong>${money(t.amount)}</strong></p></div><div class="modal-footer"><button class="button primary" data-action="close-modal">Закрыть</button></div>`);}
enableReviewPhotoViewer();
function adminReviewMedia(review){
 if(!review.media?.length)return '';
 return `<div class="admin-review-media">${review.media.map(file=>file.type==='video'
  ? `<video ${adminMediaSource(file.url)} controls playsinline preload="none"></video>`
  : `<button type="button" class="review-photo-thumb" data-review-photo aria-label="Увеличить фото к отзыву">
      <img ${adminMediaSource(file.url)} alt="Фото к отзыву" loading="lazy">
    </button>`).join('')}</div>`;
}
function renderReviews(){
 const all=state.data.reviews;const rows=filtered(all,['customer_name','product_name','text']).filter(r=>state.filter==='all'||r.status===state.filter);
 return pageHeading('Отзывы')+`<section class="panel"><div class="panel-tabs-row">${tabs([['all','Все отзывы',all.length],['pending','На модерации',all.filter(r=>r.status==='pending').length],['published','Опубликованные'],['hidden','Скрытые']])}</div><div class="toolbar">${search('Клиент, товар или текст отзыва…')}</div><div class="reviews-list">${rows.length?rows.map(r=>`<article class="review"><div class="review-top"><div class="person-cell"><span class="avatar color-${r.customer_id%4}">${e(r.customer_name.split(' ').map(n=>n[0]).join(''))}</span><div><strong>${e(r.customer_name)}</strong><small>${date(r.created_at)}</small></div></div>${badge(r.status)}</div><div class="stars" aria-label="${r.rating} из 5">${'★'.repeat(r.rating)}<span>${'★'.repeat(5-r.rating)}</span></div><p>${e(r.text)}</p>${adminReviewMedia(r)}<div class="review-bottom"><span>${icon('box')}${e(r.product_name)}</span><div>${r.status!=='published'?button('review-publish','Опубликовать','check','secondary',`data-id="${r.id}"`):''}${r.status!=='hidden'?button('review-hide','Скрыть','eye','ghost',`data-id="${r.id}"`):''}${button('review-delete','Удалить','trash','danger',`data-id="${r.id}"`)}</div></div></article>`).join(''):all.length?empty():empty('Отзывов пока нет','')}</div></section>`;
}
function renderReferrals(){
 const d=state.data;const refs=d.referrals;
 return pageHeading('Реферальная программа')+referralMetrics(refs)+`<div class="referral-settings"><section class="panel settings-panel"><div class="section-heading"><h2>Условия программы</h2><span class="badge ${d.referral.enabled?'published':'hidden'}">${d.referral.enabled?'Включена':'Отключена'}</span></div><form id="referral-form"><label class="switch-row"><span><strong>Реферальная программа</strong><small>Доступна для подключения в Mini App</small></span><input class="switch" name="enabled" type="checkbox" ${d.referral.enabled?'checked':''}></label><p class="field-hint">За первый выполненный заказ начисляется 3%, 5% или 7% в зависимости от номера рекомендации за месяц. Срок выполнения заказа — 7 дней с перехода.</p><div class="form-error" role="alert"></div><button class="button primary" type="submit">${icon('check')}Сохранить</button></form></section></div><section class="panel"><div class="section-heading"><h2>Приглашения</h2><span class="muted">${refs.length} записей</span></div><div class="table-scroll"><table class="mobile-records"><thead><tr><th>Пригласил</th><th>Код</th><th>Новый клиент</th><th>Дата</th><th>Статус</th><th>Начислено</th></tr></thead><tbody>${refs.map(r=>`<tr><td data-label="Пригласил"><strong>${e(r.inviter_name)}</strong></td><td data-label="Код"><button class="code-chip" data-action="copy" data-value="${e(r.referral_code)}">${e(r.referral_code)}${icon('copy')}</button></td><td data-label="Новый клиент">${e(r.invitee_name)}</td><td class="muted" data-label="Дата">${date(r.created_at)}</td><td data-label="Статус"><span class="badge ${r.rewarded?'published':r.status==='rejected'?'hidden':'pending'}"><i></i>${r.rewarded?'Успешная':r.status==='rejected'?'Отклонена':'В ожидании'}</span></td><td data-label="Начислено">${r.rewarded?money(r.reward_amount):'—'}</td></tr>`).join('')}</tbody></table>${refs.length?'':empty('Приглашений пока нет','')}</div></section>`;
}
function settingsSaveButton(){
 return `<div class="form-error" role="alert"></div><button type="submit" class="button primary">${icon('check')}Сохранить изменения</button>`;
}
function renderPaymentSettings(p){
 const percent=p.mode==='percent';
 return `<section class="panel settings-panel shop-settings-card">
  <div class="section-heading"><h2>Оплата</h2></div>
  <form id="payment-settings-form">
   <fieldset class="shop-payment-methods">
    <legend>Доступные способы оплаты</legend>
    <label class="shop-toggle"><input class="switch" type="checkbox" name="cash" ${p.cash?'checked':''}>Наличными</label>
    <label class="shop-toggle"><input class="switch" type="checkbox" name="transfer" ${p.transfer?'checked':''}>Переводом</label>
   </fieldset>
   <fieldset class="shop-commission" ${p.transfer?'':'hidden'}>
    <legend>Комиссия за перевод</legend>
    <div class="shop-commission-modes">
     <label><input type="radio" name="mode" value="percent" ${percent?'checked':''}><span>% от суммы</span></label>
     <label><input type="radio" name="mode" value="per_item" ${percent?'':'checked'}><span>За ед. товара</span></label>
    </div>
    <label for="commission-value">Размер комиссии</label>
    <div class="shop-commission-value">
     <input id="commission-value" name="value" inputmode="${percent?'decimal':'numeric'}" value="${p.value}" ${p.transfer?'required':''} aria-describedby="commission-description">
     <span id="commission-unit" aria-hidden="true">${percent?'%':'₽'}</span>
    </div>
    <p class="field-hint" id="commission-description">${commissionDescription(p.mode)}</p>
   </fieldset>
   ${settingsSaveButton()}
  </form>
 </section>`;
}
const commissionDescription=mode=>mode==='percent'
 ? 'От стоимости товаров до списания бонусов, без доставки. Округляем до целого рубля.'
 : 'Фиксированная сумма за каждую единицу товара в заказе.';
function messageField(texts, key, label, hint=''){
 const value=texts[key]||'';
 return `<div class="shop-message-field">
  <label for="text-${key}">${label}</label>
  ${hint?`<p class="field-hint" id="text-${key}-hint">${hint}</p>`:''}
  <textarea id="text-${key}" name="${key}" rows="4" maxlength="2000" ${hint?`aria-describedby="text-${key}-hint"`:''}>${e(value)}</textarea>
  <small class="shop-message-count" data-count-for="${key}">${value.length} / 2000</small>
 </div>`;
}
function renderBotTexts(texts){
 return `<form class="content-form-layout shop-settings-layout" id="bot-texts-form">
  <section class="panel settings-panel shop-settings-card">
   <div class="section-heading"><h2>Приветствие в боте</h2></div>
   ${messageField(texts,'welcome','Сообщение на /start','Бот отправит его в личном чате. Пустое поле отключает отправку.')}
   <p class="field-hint">Подстановки: <code>{firstName}</code> <code>{lastName}</code> <code>{fullName}</code> <code>{username}</code> <code>{shopName}</code></p>
   <label class="shop-toggle"><input type="checkbox" class="switch" name="welcomeButton" ${texts.welcomeButton?'checked':''}>Кнопка «Открыть магазин» под сообщением</label>
   <fieldset class="shop-welcome-button" ${texts.welcomeButton?'':'hidden disabled'}>
    <label>Текст кнопки<input name="welcomeButtonLabel" maxlength="64" value="${e(texts.welcomeButtonLabel)}" placeholder="Открыть магазин"></label>
    <label>Ссылка на витрину<input name="welcomeButtonUrl" type="url" maxlength="2048" placeholder="https://example.ru/miniapp" value="${e(texts.welcomeButtonUrl)}" required></label>
   </fieldset>
  </section>
  <section class="panel settings-panel shop-settings-card">
   <div class="section-heading"><h2>Уведомления о заказе</h2></div>
   <p class="field-hint">Пустые поля отключают отправку. Подстановки: <code>{orderId}</code> <code>{shopName}</code> <code>{customerName}</code>. В сообщениях можно использовать HTML Telegram, например <code>&lt;b&gt;</code> и <code>&lt;i&gt;</code>.</p>
   ${messageField(texts,'placed','Заказ оформлен','После оформления заказа в витрине.')}
   ${messageField(texts,'accepted','Заказ принят в работу')}
   ${messageField(texts,'completed','Заказ выполнен','Дополнительные подстановки: <code>{bonus}</code> и <code>{bonus_balance}</code>.')}
   ${messageField(texts,'cancelled','Заказ отменён')}
   ${settingsSaveButton()}
  </section>
 </form>`;
}
function renderTelegramSettings(shop, notifications) {
 const canUseTelegram=embeddedAdmin&&adminTelegram()?.initData&&state.data.user.telegram?.enabled;
 return `<section class="panel settings-panel shop-settings-card">
  <div class="section-heading"><h2>Настройки Telegram</h2></div>
  <form id="shop-form">
   <div class="form-grid">
    <label>Бот для ссылок на товары<input name="botUsername" maxlength="32" value="${e(shop.botUsername||'gas_shop_vape_bot')}" placeholder="Имя бота"></label>
    <div><label>Telegram ID менеджера<input name="managerTelegramId" inputmode="numeric" value="${e(shop.managerTelegramId)}" aria-describedby="manager-telegram-hint"></label>
     <p class="field-hint" id="manager-telegram-hint">Этот ID даёт автовход через админ-бота. Для уведомлений нажмите «Старт» в чате с ним.</p>
    </div>
    <div><label>Username менеджера<input name="managerTelegramUsername" maxlength="33" value="${e(shop.managerTelegramUsername)}" placeholder="@username" aria-describedby="manager-username-hint"></label>
     <p class="field-hint" id="manager-username-hint">По этому имени покупатель откроет ваш чат с заготовкой сообщения о заказе.</p>
    </div>
   </div>
   ${settingsSaveButton()}
  </form>
  <div class="telegram-notification-settings">
   ${canUseTelegram?button('telegram-manager-contact','Использовать мой Telegram','users','secondary','type="button"'):''}
   ${button('test-order-notification','Проверить уведомления','bell','secondary','type="button"')}
   <p class="field-hint" id="order-notification-feedback" role="status">${e(notifications?.error)}</p>
  </div>
 </section>`;
}
function renderLoyaltySettings(loyalty){
 return `<div class="content-form-layout shop-settings-layout">
  <section class="panel settings-panel shop-settings-card">
   <div class="section-heading"><h2>Программа лояльности</h2></div>
   <form id="loyalty-settings-form">
    <p class="field-hint">1 балл = 1 ₽. Баллы начисляются после выполнения заказа.</p>
    <fieldset class="shop-loyalty-mode">
     <legend>Как начисляется кэшбек</legend>
     <label class="shop-toggle"><input type="radio" name="mode" value="percent" ${loyalty.mode==='percent'?'checked':''}>Процент от стоимости товаров</label>
     <label class="shop-toggle"><input type="radio" name="mode" value="per_item" ${loyalty.mode==='per_item'?'checked':''}>Баллы за каждый товар</label>
    </fieldset>
    <label id="loyalty-percent-row" ${loyalty.mode==='per_item'?'hidden':''}>Кэшбек, %<input type="number" name="percent" min="0" max="100" step="0.01" value="${loyalty.percent}" ${loyalty.mode==='per_item'?'disabled':'required'}></label>
    <p class="field-hint">Для режима «Баллы за каждый товар» укажите кэшбек в карточке товара.</p>
    <label>Максимум списания баллов, %<input type="number" name="maxSpendPercent" min="0" max="100" step="1" value="${loyalty.maxSpendPercent}" required></label>
    ${settingsSaveButton()}
   </form>
  </section></div>`;
}
async function signInWithTelegram(){
 const initData=adminTelegram()?.initData;
 if(!embeddedAdmin||!initData)throw new Error('Откройте панель через админ-бота.');
 state.user=await api('/admin-miniapp/telegram-login',{method:'POST',body:{init_data:initData}});
 await refresh();
}
const broadcastAudiences={all:'Все подписчики',purchased:'С выполненными заказами',new:'Без выполненных заказов'};
let broadcastSnapshot;

function renderBroadcasts(){
 return pageHeading('Рассылки',button('reload-broadcasts','Обновить','clock','secondary')+
  button('new-broadcast','Новая рассылка','plus','primary','disabled'))+`
  <section class="panel broadcast-panel">
   <p class="broadcast-hint">Клиенты подписываются командой <code>/subscribe</code> в боте витрины. Отписаться можно через <code>/unsubscribe</code>.</p>
   <p class="broadcast-hint" id="broadcast-status" role="status">Загружаем рассылки…</p>
   <div id="broadcast-list"></div>
  </section>`;
}
async function loadBroadcasts(){
 const list=$('#broadcast-list');
 if(!list||list.dataset.loading)return;
 list.dataset.loading='true';
 try {
  const data=await api('/broadcasts');
  if(!list.isConnected)return;
  broadcastSnapshot=data;
  $('[data-action="new-broadcast"]').disabled=!data.ready&&!data.canTest;
  $('#broadcast-status').textContent=data.ready
   ? data.counts.all?`Подписчиков: ${data.counts.all}`:'Подписчиков: 0. Для проверки отправьте /subscribe в личном чате с ботом витрины.'
   : data.issue||'Бот витрины пока не получает команды подписки.';
  list.innerHTML=data.campaigns.length?`<ol class="broadcast-list">
   ${data.campaigns.map(c=>`<li class="broadcast-record">
    <div><small>№ ${c.id} · ${dateTime(c.created_at)} · ${e(broadcastAudiences[c.audience])}</small>
     ${c.title?`<strong>${e(c.title)}</strong>`:''}<p>${e(c.body)}</p>${c.has_image?'<small>С фотографией</small>':''}</div>
    <div><span class="badge ${c.pending?'pending':'published'}">${c.pending?(c.current_bot?(data.ready?'В очереди':'Отправка приостановлена'):'Ожидает прежнего бота'):'Завершена'}</span>
     <small>Отправлено: ${c.sent} из ${c.total}${c.pending?` · ждут: ${c.pending}`:''}</small>
     ${c.failed||c.skipped||c.unknown?`<small>Ошибки: ${c.failed} · пропущено: ${c.skipped} · без подтверждения: ${c.unknown}</small>`:''}</div>
   </li>`).join('')}</ol>`:empty('Рассылок пока нет','');
 } catch(error) {
  if(list.isConnected)$('#broadcast-status').textContent=error.message;
 } finally {delete list.dataset.loading;}
}
function openBroadcast(){
 const data=broadcastSnapshot;
 if(!data||(!data.ready&&!data.canTest))return;
 const live=data.ready&&data.counts.all>0;
 openModal('Новая рассылка','',`<form id="broadcast-form">
  <input type="hidden" name="request_key" value="${crypto.randomUUID()}">
  <p class="field-hint">Сообщение получат только подписчики бота витрины из выбранной аудитории.</p>
  <label>Условие аудитории<select name="audience">${Object.entries(broadcastAudiences).map(([key,label])=>
   `<option value="${key}" ${!live||data.counts[key]?'':'disabled'}>${e(label)} · ${data.counts[key]}</option>`).join('')}</select></label>
  <label>Фото <span class="muted">(необязательно)</span><input type="file" name="photo" accept="image/jpeg,image/png,image/webp"></label>
  <p class="field-hint">JPG, PNG или WebP до 5 МБ. Telegram ограничивает длину подписи к фото.</p>
  <label>Заголовок <span class="muted">(необязательно)</span><input name="title" maxlength="256"></label>
  <label>Текст сообщения<textarea name="body" maxlength="4096" rows="6" required></textarea></label>
  <p class="field-hint" data-broadcast-count>0 из ${data.limits.text} символов с учётом заголовка</p>
  ${live?'<label class="broadcast-confirm"><input type="checkbox" required> Подтверждаю отправку выбранной аудитории</label>':''}
  ${data.canTest?'':'<p class="field-hint">Укажите Telegram ID менеджера и подключите бота витрины, чтобы получить тест.</p>'}
  <p class="form-error" role="alert"></p>
  <div class="modal-footer broadcast-footer">
   <button type="button" class="button secondary" data-action="close-modal">Отмена</button>
   <button type="submit" class="button secondary" value="test" formnovalidate ${data.canTest?'':'disabled'}>Тест администратору</button>
   <button type="submit" class="button primary" value="launch" ${live?'':'disabled'}>Запустить рассылку</button>
  </div>
 </form>`,false,'catalog-drawer broadcast-drawer');
}
function updateBroadcastCount(){
 const form=$('#broadcast-form');
 const title=form.elements.title.value.trim();
 const length=form.elements.body.value.trim().length+(title?title.length+2:0);
 const limit=broadcastSnapshot.limits[form.elements.photo.files.length?'photo':'text'];
 $('[data-broadcast-count]',form).textContent=`${length} из ${limit} символов с учётом заголовка`;
 form.elements.body.setCustomValidity(length>limit?'Сократите сообщение, чтобы оно уместилось в Telegram.':'');
}
document.addEventListener('input',event=>{if(event.target.form?.id==='broadcast-form')updateBroadcastCount();});
document.addEventListener('change',event=>{
 if(event.target.form?.id==='broadcast-form'&&event.target.name==='photo')updateBroadcastCount();
});
function renderDeliverySettings(delivery) {
 return `<section class="panel settings-panel shop-settings-card">
  <div class="section-heading"><h2>Доставка</h2></div>
  <form id="delivery-settings-form">
   <div class="form-grid">
    <label>Цена доставки, ₽<input type="number" name="fee" min="0" max="100000000" step="1" value="${delivery.fee}" required></label>
    <div><label>Бесплатно от, ₽<input type="number" name="freeFrom" min="0" max="100000000" step="1" value="${delivery.freeFrom??''}" aria-describedby="delivery-threshold-hint"></label>
     <p class="field-hint" id="delivery-threshold-hint">Пустое поле отключает порог. Считается стоимость товаров до списания баллов.</p>
    </div>
   </div>
   <p class="field-hint">После сохранения тариф применяется к доставке по метро и по адресу.</p>
   ${settingsSaveButton()}
  </form>
 </section>`;
}
function renderContent(){
 const d=state.data,s=d.shop;
 const tabs=[['info','Информация о магазине'],['delivery','Доставка'],['banners','Баннеры'],['texts','Тексты'],['loyalty','Лояльность']];
 const requestedTab=new URLSearchParams(location.hash.split('?')[1]).get('tab');
 const activeTab=tabs.some(([key])=>key===requestedTab)?requestedTab:'info';
 const tabBar=`<div class="content-tabs" role="group" aria-label="Настройки магазина">${tabs.map(([key,label])=>
  `<button type="button" data-action="content-tab" data-value="${key}" aria-pressed="${activeTab===key}"
   class="${activeTab===key?'active':''}">${label}${key==='banners'?` <span>${d.banners.length}</span>`:''}</button>`).join('')}</div>`;
 let content;
 if(activeTab==='info'){
  content=`<div class="content-form-layout shop-settings-layout">
   ${renderTelegramSettings(s,d.orderNotifications)}
   ${renderPaymentSettings(d.payment||paymentDefaults)}
  </div>`;
 }else if(activeTab==='delivery'){
  content=`<div class="content-form-layout shop-settings-layout">${renderDeliverySettings(d.delivery||deliveryDefaults)}</div>`;
 }else if(activeTab==='texts')content=renderBotTexts(d.texts||{});
 else if(activeTab==='loyalty')content=renderLoyaltySettings(d.loyalty||loyaltyDefaults);
 else content=`<div class="banner-toolbar"><span class="muted">Баннеры на главной странице магазина</span>${button('add-banner','Добавить баннер')}</div><div class="banner-grid">${d.banners.length?d.banners.map(b=>`<article class="panel banner-card"><div class="banner-visual ${b.image?'has-image':''}" style="--banner-color:${e(b.color)}">${b.image?`<img class="banner-cover" ${adminMediaSource(b.image)} alt="${e(b.title)}">`:''}<span class="banner-brand">${e(s.name)}</span><h2>${e(b.title)}</h2><p>${e(b.subtitle)}</p><span class="banner-circle"></span><span class="banner-arrow">${icon('arrow')}</span></div><div class="banner-card-bottom"><span class="badge ${b.active?'published':'hidden'}"><i></i>${b.active?'Активен':'Скрыт'}</span><div><button class="icon-button" data-action="edit-banner" data-id="${b.id}" aria-label="Редактировать баннер">${icon('edit')}</button><button class="icon-button danger" data-action="delete-banner" data-id="${b.id}" aria-label="Удалить баннер">${icon('trash')}</button></div></div></article>`).join(''):`<div class="panel banner-empty">${empty('Баннеров пока нет','Создайте первый баннер для главной страницы магазина.',button('add-banner','Добавить первый баннер'))}</div>`}</div>`;
 return pageHeading('Редактирование')+tabBar+content;
}
function openModal(title,subtitle,content,wide=false,variant=''){
 if(!document.body.classList.contains('modal-open'))previousFocus=document.activeElement;
 $('#overlay-root').innerHTML=`<div class="modal-backdrop ${variant}" data-action="backdrop-close"><section class="modal ${wide?'wide':''}" role="dialog" aria-modal="true" aria-labelledby="modal-title" tabindex="-1"><header class="modal-header"><div><h2 id="modal-title">${e(title)}</h2>${subtitle?`<p>${e(subtitle)}</p>`:''}</div><button class="icon-button" data-action="close-modal" aria-label="Закрыть">${icon('close')}</button></header><div class="modal-content">${content}</div></section></div>`;document.body.classList.add('modal-open');$('.modal').focus();
}
function closeModal(){
 const id=productCard?.id;
 productCard=null;
 $('#overlay-root').innerHTML='';
 document.body.classList.remove('modal-open');
 if(previousFocus?.isConnected)previousFocus.focus();
 else if(id)$(`[data-action="open-product"][data-id="${id}"]`)?.focus({preventScroll:true});
 previousFocus=null;
}
function dismissModal(){
 if(productCard&&!$('.catalog-drawer'))openProductCard(productCard.id);
 else closeModal();
}
function documentNeedsCloseButton(){
 return $('.purchase-modal [data-document-kind="purchase"], .purchase-modal [data-document-kind="sale"]');
}
function openProductCard(id){
 const product=state.data.products.find(p=>p.id===id);
 if(!product){closeModal();return;}
 if(productCard?.id!==id)productCard={id,tab:'options',photo:0};
 const existing=$('.catalog-drawer .modal');
 const content=renderProductDetails(state.data,product,productCard,catalogHelpers,false);
 if(existing){
  const {scrollTop}=existing;
  $('#modal-title',existing).textContent=product.name;
  $('.modal-content',existing).innerHTML=content;
  existing.scrollTop=scrollTop;
  existing.focus({preventScroll:true});
 }else openModal(product.name,'',content,false,'catalog-drawer');
}
function redrawProductCard(){
 if(productCard)openProductCard(productCard.id);
 else renderMain();
}
function productActionsModal(){
 const count=state.selected.size;
 if(!count){
  openModal('Действия с товарами','','<p>Отметьте товары в списке, чтобы выбрать действие.</p>');
  return;
 }
 const archived=state.filter==='archived';
 openModal('Действия с товарами',`Выбрано: ${count}`,`<div class="catalog-bulk-actions">
  <button class="button secondary" data-action="apply-product-action" data-value="${archived?'restore':'archive'}">${icon('box')}${archived?'Восстановить':'В архив'}</button>
  <button class="button secondary" data-action="apply-product-action" data-value="hide">${icon('eye')}Скрыть с витрины</button>
  <button class="button secondary danger" data-action="delete-selected-products">${icon('trash')}Удалить</button>
 </div>`);
}
const formActions=(label='Сохранить изменения')=>`<div class="form-error" role="alert"></div><div class="modal-footer"><button type="button" class="button secondary" data-action="close-modal">Отмена</button><button type="submit" class="button primary">${icon('check')}${label}</button></div>`;
function formattedDescription(value){return String(value||'').split('\n').map(line=>{const match=/^(##|###) (.*)$/.exec(line);const text=e(match?match[2]:line).replace(/\*\*([^\n]*?)\*\*/g,'<strong>$1</strong>').replace(/_([^\n]*?)_/g,'<em>$1</em>').replace(/\[color=(#[0-9a-fA-F]{6})\]([^\n]*?)\[\/color\]/g,'<span style="color:$1">$2</span>');return match?`<${match[1]==='##'?'h2':'h3'}>${text}</${match[1]==='##'?'h2':'h3'}>`:`<p>${text||'<br>'}</p>`;}).join('');}
function descriptionEditor(value,id,label,name='description'){return `<div class="description-editor"><label for="${id}">${label}</label><div class="description-toolbar" role="group" aria-label="Форматирование описания"><button type="button" data-action="description-inline" data-editor="${id}" data-value="**" aria-label="Жирный"><strong>Ж</strong></button><button type="button" data-action="description-inline" data-editor="${id}" data-value="_" aria-label="Курсив"><em>К</em></button><button type="button" data-action="description-heading" data-editor="${id}" data-value="##">H2</button><button type="button" data-action="description-heading" data-editor="${id}" data-value="###">H3</button><button type="button" data-action="description-heading" data-editor="${id}" data-value="" aria-label="Обычный абзац">¶</button><label>Цвет<input type="color" data-description-color="${id}" value="#087fff" aria-label="Цвет текста описания"></label></div><textarea id="${id}" name="${name}" rows="5" maxlength="2000">${e(value)}</textarea><small class="muted">Выделите текст для жирного, курсива или цвета. H2, H3 и ¶ меняют текущий абзац.</small><div class="description-preview" aria-label="Предпросмотр описания">${formattedDescription(value)}</div></div>`;}
function renderProductPhotos(form) {
 const images=form._photos||[],busy=form.dataset.photosLoading==='true';
 form.querySelector('[name=image]').value=images[0]||'';
 form.querySelector('[name=images]').value=JSON.stringify(images);
 form.querySelector('#product-photo-preview').innerHTML=images.length?images.map((image,index)=>`<div class="product-photo-tile"><div class="photo-tile-image">${artwork(image,true)}</div><small>${index===0?'Главное фото':`Фото ${index+1}`}</small><div><button type="button" class="icon-button" data-action="primary-product-photo" data-value="${index}" aria-label="Сделать главным фото ${index+1}" ${busy||index===0?'disabled':''}>${icon('star')}</button><button type="button" class="icon-button danger" data-action="delete-product-photo" data-value="${index}" aria-label="Удалить фото ${index+1}" ${busy?'disabled':''}>${icon('trash')}</button></div></div>`).join(''):'<div class="product-photo-empty">'+artwork('')+'</div>';
}
function productModal(id){
 const p=state.data.products.find(p=>p.id===id)||{name:'',sku:'',category:state.category==='all'?'':state.category,price:0,cost:0,stock:0,sort_order:100,active:1,image:'',images:[],description:''};
 const images=p.images?.length?[...p.images]:(/^data:image\/|^\/api\/images\//.test(p.image)?[p.image]:[]);
 const key=Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');
 openModal(id?'Редактировать товар':'Добавить товар','',`<form id="product-form" data-id="${id||''}">
 <input type="hidden" name="request_key" value="${key}">
 <div class="photo-editor product-photos-editor"><div id="product-photo-preview"></div><input type="hidden" name="image"><input type="hidden" name="images">
 <label>Фото товара<input id="product-photo-file" aria-label="Фото товара" type="file" multiple accept="image/jpeg,image/png,image/webp"><small>До 10 фото JPG, PNG или WebP, каждое до 10 МБ. Первое фото показывается в каталоге.</small></label><p id="photo-progress" role="status" aria-live="polite"></p><p id="photo-error" class="form-error" role="alert"></p></div>
 <label>Отображение фото<select name="image_fit" aria-label="Отображение фото"><option value="auto" ${(p.image_fit||'auto')==='auto'?'selected':''}>Автоматически</option><option value="contain" ${p.image_fit==='contain'?'selected':''}>Товар целиком</option><option value="cover" ${p.image_fit==='cover'?'selected':''}>Заполнить рамку</option></select><small>Автоматический режим сохраняет целиком узкие товары. «Заполнить рамку» увеличивает фото с обрезкой краёв.</small></label>
 <label>Название<input name="name" value="${e(p.name)}" required maxlength="200"></label>
 <label>Категория<input name="category" aria-label="Категория" value="${e(p.category)}" list="categories" maxlength="80" placeholder="Без категории"><datalist id="categories">${(state.data.categories||[]).map(c=>`<option value="${e(c)}">`).join('')}</datalist></label>
 <div class="form-grid three"><label>Цена, ₽<input name="price" type="number" min="0" max="100000000" step="1" required value="${p.price}"></label><label>Закупка, ₽<input name="cost" type="number" min="0" max="100000000" step="1" required value="${p.cost}"></label><label>Кэшбек, баллы<input name="cashback_points" type="number" min="0" max="1000000" step="1" required value="${p.cashback_points??0}"></label></div>
 <label>Сортировка<input name="sort_order" type="number" min="0" max="1000000" step="1" inputmode="numeric" required value="${p.sort_order}"><small>Чем меньше число, тем выше товар в ручном порядке.</small></label>
 <div><label for="product-card-badge">Плашка на карточке</label>
 <input id="product-card-badge" name="card_badge" maxlength="32" value="${e(p.card_badge)}" placeholder="Например, Требует сборки" aria-describedby="product-card-badge-hint">
 <p id="product-card-badge-hint" class="field-hint">Пустое поле скрывает плашку.</p></div>

 <p class="field-hint">Остатки поступают через документы закупки.</p>
 ${descriptionEditor(p.short_description,'product-short-description','Краткое описание','short_description')}${descriptionEditor(p.description,'product-description','Описание')}<label class="switch-row"><span><strong>Товар в работе</strong><small>Выключите, чтобы перенести в архив. Отзывы и история сохранятся.</small></span><input type="checkbox" class="switch" name="active" ${p.active?'checked':''}></label>${id?`<label class="switch-row"><span><strong>Показывать в боте</strong><small>Видимость не переносит товар в архив.</small></span><input type="checkbox" name="visible" ${p.visible?'checked':''} ${p.stock===0?'disabled':''}></label>`:''}${formActions(id?'Сохранить':'Добавить товар')}</form>`);
 const form=$('#product-form');form._photos=images;renderProductPhotos(form);
}
function manageCategories(){
 openModal('Порядок категорий','Перетащите категорию или используйте стрелки. Этот порядок будет показан в боте.',`<form id="category-order-form"><div class="category-manager" id="category-order-list"></div>${formActions('Сохранить порядок')}</form>`);
 const form=$('#category-order-form');form._categories=[...state.data.categories];renderCategoryOrder();
}
function renderCategoryOrder(){
 const names=$('#category-order-form')._categories;
 $('#category-order-list').innerHTML=names.map((name,index)=>`<div draggable="true" data-category-index="${index}"><span class="category-handle" aria-hidden="true">⋮⋮</span><strong>${e(name)}</strong><button type="button" class="icon-button" data-action="move-category" data-value="${index}" data-step="-1" aria-label="Поднять ${e(name)}" ${index===0?'disabled':''}>↑</button><button type="button" class="icon-button" data-action="move-category" data-value="${index}" data-step="1" aria-label="Опустить ${e(name)}" ${index===names.length-1?'disabled':''}>↓</button><button type="button" class="icon-button danger" data-action="delete-category" data-value="${e(name)}" aria-label="Удалить категорию ${e(name)}">${icon('trash')}</button></div>`).join('')||'<p class="muted">Категорий пока нет</p>';
}
function moveCategory(from,to){const form=$('#category-order-form');if(!form||form.getAttribute('aria-busy')==='true')return;const names=form._categories;if(to<0||to>=names.length||from===to)return;names.splice(to,0,...names.splice(from,1));renderCategoryOrder();}
let draggedCategory=null;
document.addEventListener('dragstart',event=>{const row=event.target.closest('#category-order-list [data-category-index]');if(!row)return;draggedCategory=Number(row.dataset.categoryIndex);event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('text/plain',String(draggedCategory));});
document.addEventListener('dragover',event=>{if(draggedCategory!==null&&event.target.closest('#category-order-list [data-category-index]'))event.preventDefault();});
document.addEventListener('drop',event=>{const row=event.target.closest('#category-order-list [data-category-index]');if(row&&draggedCategory!==null){event.preventDefault();moveCategory(draggedCategory,Number(row.dataset.categoryIndex));}draggedCategory=null;});
document.addEventListener('dragend',()=>{draggedCategory=null;});
function deleteCategoryModal(name){
 openModal('Удалить категорию?','',`<p>Категория «${e(name)}» будет удалена. Товары останутся в разделе «Все», без категории. Остатки и история сохранятся.</p><form id="delete-category-form"><input type="hidden" name="name" value="${e(name)}">${formActions('Удалить категорию')}</form>`);
}
function customerImportModal(){
 openModal('Импорт клиентов','',`<form id="customer-import-form">
  <p class="field-hint">Загрузите TXT или вставьте список. На каждой строке укажите username и Telegram ID через пробел.</p>
  <label>Файл TXT<input type="file" name="file" accept=".txt,text/plain"></label>
  <label>Список клиентов<textarea name="text" rows="6" spellcheck="false" placeholder="client_example 123456789"></textarea></label>
  <p class="field-hint" data-import-result role="status" hidden></p>
  ${formActions('Импортировать клиентов')}
 </form>`);
}
function editCustomerModal(id){
 const c=state.data.customers.find(c=>c.id===id)||{name:'',phone:'',email:'',username:'',city:'',status:'active',banned:0};
 openModal(id?'Редактировать клиента':'Добавить клиента','',`<form id="customer-form" data-id="${id||''}"><label>Имя клиента<input name="name" value="${e(c.name)}" required maxlength="200"></label><div class="form-grid">${id?`<label>Телефон<input type="tel" name="phone" value="${e(c.phone)}" maxlength="40"></label>`:''}<label>Username<input name="username" value="${e(c.username)}" maxlength="80"></label></div><label>Статус клиента<select name="status" aria-label="Статус клиента">${[['active','Активный'],['pending','В ожидании'],['banned','Заблокирован']].map(([v,l])=>`<option value="${v}" ${(c.banned?'banned':c.status)===v?'selected':''}>${l}</option>`).join('')}</select></label>${formActions(id?'Сохранить':'Добавить клиента')}</form>`);
}
function deleteRecordsModal(kind,ids){
 const label=kind==='products'?'товар':'клиента';
 const multiple=ids.length>1;
 const title=multiple?`Удалить выбранные ${kind==='products'?'товары':'записи'}?`:`Удалить ${label}?`;
 const summary=multiple?`Выбрано: ${ids.length}`:'';
 openModal(title,summary,`<p>${multiple?'Выбранные записи будут удалены':'Запись будет удалена'} из списка. Связанные заказы и история сохранятся.</p><form id="delete-records-form" data-kind="${kind}" data-ids="${ids.join(',')}">${formActions('Удалить')}</form>`);
}
function bannerModal(id){
 const b=state.data.banners.find(b=>b.id===id)||{image:'',title:'',subtitle:'',color:'#d9edca',link:'',description:'',active:1};
 openModal(id?'Редактировать баннер':'Новый баннер','',`<form id="banner-form" data-id="${id||''}"><div class="photo-editor banner-photo-editor"><div id="banner-photo-preview">${b.image?`<img ${adminMediaSource(b.image)} alt="Изображение баннера">`:artwork('')}</div><input type="hidden" name="image" value="${e(b.image||'')}"><label>Изображение баннера<input id="banner-photo-file" aria-label="Изображение баннера" type="file" accept="image/jpeg,image/png,image/webp"><small>JPG, PNG или WebP до 10 МБ. Рекомендуемый размер 1200 × 675 пикселей (16:9). На витрине края подгоняются под общий размер, полное изображение открывается по нажатию.</small></label><button type="button" class="button secondary" data-action="remove-banner-photo">Убрать изображение</button><p id="photo-error" class="form-error" role="alert"></p></div><label>Заголовок<input name="title" value="${e(b.title)}" required maxlength="120"></label><label>Подзаголовок<input name="subtitle" value="${e(b.subtitle)}" maxlength="240"></label><div class="form-grid"><label>Цвет фона<input name="color" type="color" value="${e(b.color)}"></label></div><label>Подробное описание акции<textarea name="description" aria-label="Подробное описание акции" rows="7" maxlength="10000">${e(b.description||'')}</textarea><small>Откроется вместе с баннером при нажатии в приложении.</small></label><label class="switch-row"><span><strong>Показывать баннер</strong><small>Включить на витрине магазина</small></span><input class="switch" type="checkbox" name="active" ${b.active?'checked':''}></label>${formActions()}</form>`);
}
function declineOrderModal(id,showCancel,fromDetails){
 const order=state.data.orders.find(item=>item.id===id);
 if(order?.status!=='new')return;
 const reference=String(id).padStart(4,'0');
 const decision=showCancel?'Отменить заказ':'Отклонить заказ';
 openModal(`${decision} #${reference}?`,'',`<form id="order-form" data-id="${id}" data-quick-action>
  <input type="hidden" name="status" value="cancelled">
  <div class="form-error" role="alert"></div>
  <div class="modal-footer">
   <button type="button" class="button secondary" data-action="${fromDetails?'order-detail':'close-modal'}" data-id="${id}">Назад</button>
   <button type="submit" class="button danger-solid">${decision}</button>
  </div>
 </form>`);
}
function orderAmountDetails(order){
 const fees=[
  ['Доставка',order.delivery_fee,'+'],
  ['Комиссия за перевод',order.transfer_fee,'+'],
  [order.balance_reserved?'Списано бонусов':'Возвращено бонусов',order.balance_spent,order.balance_reserved?'−':'+']
 ].filter(([,amount])=>amount);
 return `<section class="order-detail-panel" aria-label="Состав и сумма заказа">
  ${order.items.map(item=>`<div class="order-line">
   <span>${e(item.name)}<small>${item.quantity} шт. × ${money(item.price)}</small></span>
   <strong>${money(item.quantity*item.price)}</strong>
  </div>`).join('')}
  ${fees.length?`<dl class="order-detail-fees">
   ${fees.map(([label,amount,sign])=>`<div><dt>${label}</dt><dd>${sign}${money(amount)}</dd></div>`).join('')}
  </dl>`:''}
  <div class="order-total"><span>К оплате</span><strong>${money(order.status==='cancelled'?0:orderPayable(order))}</strong></div>
 </section>`;
}
function orderFulfillmentDetails(order){
 const metro=order.delivery==='Доставка по метро';
 const received=order.address?(metro?`м. ${order.address}`:order.address):order.delivery;
 return `<div class="order-detail-panel order-detail-fulfillment">
  <div>${icon('wallet')}<span>${orderPayment(order)}</span></div>
  ${order.meeting_date?`<div>${icon('calendar')}<span>${e(formatMeetingDate(order.meeting_date))}</span></div>`:''}
  ${received?`<div>${icon(order.address?'pin':'bag')}<span>${e(received)}</span></div>`:''}
 </div>`;
}
function orderModal(id){
 const order=state.data.orders.find(item=>item.id===id);
 if(!order)return;
 const reference=String(id).padStart(4,'0');
 const statusForm=`<form id="order-form" data-id="${id}">
  <label for="order-status">Статус заказа</label>
  <select id="order-status" name="status" aria-label="Статус заказа">${['new','accepted','completed','cancelled']
   .map(status=>`<option value="${status}" ${order.status===status?'selected':''}>${statusLabels[status]}</option>`).join('')}</select>
  ${formActions('Сохранить статус')}
 </form>`;
 const quickActions=orderDetailActions(order);
 const notice=order.stock_managed
  ? (state.data.orderDelivery||[]).find(entry=>entry.order_id===id)
  : null;
 const notificationText=order.stock_managed?(notice?.delivered_at?'отправлено':notice?.last_error||state.data.orderNotifications?.error||
  (state.data.orderNotifications?.configured?'ожидает отправки':'бот не подключён')):'';
 openModal(`Заказ #${reference}`,'',`
  <div class="order-detail-header">
   <span>${icon('calendar')}${date(order.created_at)}</span>
   <span class="order-delivery-tag">${e(order.delivery)}</span>
  </div>
  ${orderTelegramContact(order,true)}
  ${orderAmountDetails(order)}
  ${orderFulfillmentDetails(order)}
  ${quickActions}
  ${embeddedPhone?.matches?`<details class="order-status-editor"><summary>Статус · ${statusLabels[order.status]}</summary>${statusForm}</details>`:statusForm}
  ${notificationText?`<p class="field-hint">Уведомление менеджеру: ${e(notificationText)}.</p>`:''}
 `,false,'order-detail-dialog');
}
function customerModal(id){
 const c=state.data.customers.find(customer=>customer.id===id);
 const orders=state.data.orders.filter(order=>order.customer_id===id);
 const phone=embeddedPhone?.matches;
 const mobileFacts=phone?`<dl class="tg-customer-facts">
  <div><dt>Сумма заказов</dt><dd>${money(c.order_total)}</dd></div>
  ${c.last_order?`<div><dt>Последний заказ</dt><dd>${dateTime(c.last_order)}</dd></div>`:''}
 </dl>`:'';
 const actions=phone?`<div class="tg-customer-detail-actions">
  ${button('edit-customer','Редактировать','edit','secondary',`data-id="${id}"`)}
  ${button('delete-customer','Удалить','trash','secondary danger',`data-id="${id}"`)}
 </div>`:'';
 openModal(c.name,`Клиент с ${date(c.joined)}`,`
  <div class="customer-summary">
   <span class="avatar large-avatar color-${id%4}" aria-hidden="true">${e(c.name.split(' ').map(value=>value[0]).join(''))}</span>
   <div>
    ${c.username?`<strong>@${e(c.username)}</strong>`:`<strong>ID ${String(c.id).padStart(5,'0')}</strong>`}
    <p>${e(c.phone||'Телефон не указан')}</p>
   </div>
   ${phone?customerBadge(c):''}
  </div>
  ${actions}
  <div class="detail-stats">
   <div><small>Заказов</small><strong>${c.orders_count}</strong></div>
   <div><small>Покупки</small><strong>${money(c.spent)}</strong></div>
   <div><small>Реферальный код</small><strong>${e(c.referral_code)}</strong></div>
  </div>
  ${mobileFacts}
  <div class="detail-section">
   <h3>Рубли на балансе</h3>
   <div class="customer-balance-row"><strong>${money(c.balance??0)}</strong><button class="button secondary" data-action="customer-balance" data-id="${id}">${icon('wallet')}Изменить баланс</button></div>
  </div>
  <div class="detail-section">
   <h3>История заказов</h3>
   ${orders.length?orders.map(order=>`<button class="customer-order" data-action="order-detail" data-id="${order.id}"><strong>#${String(order.id).padStart(4,'0')}</strong>${badge(order.status)}<span>${money(orderGross(order))}</span>${icon('chevron')}</button>`).join(''):empty('Заказов пока нет','Покупки клиента появятся здесь.')}
  </div>
  <div class="modal-footer">
   <button class="button secondary ${c.banned?'':'danger'}" data-action="toggle-customer" data-id="${id}">${icon('lock')}${c.banned?'Разблокировать клиента':'Заблокировать клиента'}</button>
   <button class="button primary" data-action="close-modal">Готово</button>
  </div>`,false,phone?'tg-customer-dialog':'');
}
function customerFiltersModal(){
 const statusFields=embeddedPhone?.matches?`<fieldset class="tg-customer-status">
  <legend>Статус</legend>
  <div>${customerStatuses.map(([value,label])=>`<label><input type="radio" name="status" value="${value}" ${state.filter===value?'checked':''}><span>${label}</span></label>`).join('')}</div>
 </fieldset>`:'';
 openModal('Фильтры клиентов','',`<form id="customer-filters-form">
  ${statusFields}
  <label>Сумма покупок от, ₽<input name="minSpent" type="number" min="0" step="1" value="${state.customerMinSpent}"></label>
  <label>Количество заказов от<input name="minOrders" type="number" min="0" step="1" value="${state.customerMinOrders}"></label>
  ${formActions('Применить')}
  <button type="button" class="text-button" data-action="reset-customer-filters">Сбросить фильтры</button>
 </form>`);
}
const customerBalanceDrafts=new Map();
async function customerBalanceModal(id){
 const c=state.data.customers.find(customer=>customer.id===id);if(!c)throw new Error('Клиент не найден.');
 const current=await api(`/customers/${id}/balance`),pending=customerBalanceDrafts.get(id);
 c.balance=current.balance;renderMain();
 openModal('Рубли клиента',c.name,`<form id="customer-balance-form" data-id="${id}">
  <input type="hidden" name="request_key" value="${e(pending?.request_key||crypto.randomUUID())}">
  <input type="hidden" name="expected_balance" value="${pending?.expected_balance??current.balance}">
  <p>Текущий баланс: <strong id="customer-balance-current">${money(current.balance)}</strong></p>
  <label for="customer-balance-operation">Операция</label><select id="customer-balance-operation" name="operation" ${pending?'disabled':''}>
    <option value="credit">Начислить рубли</option>
    <option value="debit" ${pending?.operation==='debit'?'selected':''}>Списать рубли</option>
  </select>
  <label for="customer-balance-value">Сумма, ₽<input id="customer-balance-value" name="amount" type="number" min="1" max="100000000" step="1" value="${pending?.amount??''}" required ${pending?'readonly':''}></label>
  <label for="customer-balance-reason">Причина (необязательно)<textarea id="customer-balance-reason" name="reason" maxlength="500" rows="2" ${pending?'readonly':''}>${e(pending?.reason??'')}</textarea></label>
  ${!c.telegram_id?'<p class="field-hint">Для отображения баланса в боте выберите клиента, созданного при заказе из Mini App. Эта запись пока не связана с Telegram ID.</p>':''}
  <p id="customer-balance-pending" class="field-hint">${pending?'Проверим предыдущее сохранение. Повтор не изменит баланс второй раз.':''}</p>
  ${formActions(pending?'Проверить сохранение':'Сохранить операцию')}</form>
  ${current.history.length?`<details class="balance-adjustment-history"><summary>Последние ручные изменения</summary>${current.history.map(row=>`<div class="balance-adjustment"><strong>${money(row.old_balance)} → ${money(row.new_balance)}</strong><small>${dateTime(row.created_at)} · ${e(row.admin_name)}</small>${row.reason?`<small>${e(row.reason)}</small>`:''}</div>`).join('')}</details>`:''}`);
 if(pending)$('#customer-balance-form')._balanceRequest=pending;
}
async function saveCustomerBalance(form,fields){
 const id=Number(form.dataset.id),operation=$('[name=operation]',form),amount=$('[name=amount]',form),reason=$('[name=reason]',form);
 const payload=form._balanceRequest||customerBalanceDrafts.get(id)||{operation:fields.operation,amount:Number(fields.amount),reason:fields.reason,expected_balance:Number(fields.expected_balance),request_key:fields.request_key};
 form._balanceRequest=payload;customerBalanceDrafts.set(id,payload);operation.disabled=true;amount.readOnly=reason.readOnly=true;
 let result;
 try {result=await api(`/customers/${id}/balance`,{method:'PATCH',body:payload});}
 catch(error){
  if([400,404,409].includes(error.status)){
   customerBalanceDrafts.delete(id);form._balanceRequest=null;operation.disabled=false;amount.readOnly=reason.readOnly=false;
   if(form.isConnected){
    $('[name=request_key]',form).value=crypto.randomUUID();
    if(error.status===409){
     const current=await api(`/customers/${id}/balance`);
     const cached=state.data.customers.find(customer=>customer.id===id);if(cached){cached.balance=current.balance;renderMain();}
     if(form.isConnected){$('[name=expected_balance]',form).value=current.balance;$('#customer-balance-current').textContent=money(current.balance);$('#customer-balance-pending').textContent='Баланс изменился. Проверьте введённое значение и повторите сохранение.';}
    }
   }
  }else if(form.isConnected)$('#customer-balance-pending').textContent='Повторите сохранение, чтобы проверить результат предыдущего запроса. Данные операции зафиксированы до получения ответа.';
  throw error;
 }
 customerBalanceDrafts.delete(id);await refresh();if(form.isConnected)closeModal();toast(result.repeated?'Предыдущее сохранение подтверждено':'Баланс клиента сохранён');
}
const stockDocuments={
 purchase:{route:'purchases',label:'Закупка',field:'supplier',party:'Поставщик',placeholder:'Название поставщика',unit:'Цена закупки'},
 sale:{route:'sales',label:'Продажа',field:'customer',party:'Покупатель',placeholder:'Имя покупателя',unit:'Цена продажи'},
 writeoff:{route:'writeoffs',label:'Списание',field:'reason',party:'Причина списания',placeholder:'Например, повреждение товара',unit:'Себестоимость'}
};
let purchaseDraft=null,purchaseCategory=null,purchaseOptionsId=null,purchaseKind='purchase',documentEditing=true;
function purchaseModal(id,kind='purchase',editing=false){
 purchaseKind=kind;purchaseCategory=null;purchaseOptionsId=null;
 const {route,label,field,party,placeholder,unit}=stockDocuments[kind];
 const writeoff=kind==='writeoff';
 const saved=(state.data[route]||[]).find(document=>document.id===id);
 documentEditing=!saved||!saved.posted||editing;
 const locked=!documentEditing;
 purchaseDraft=saved
  ? {...saved,items:saved.items.map(item=>({...item,cost:kind==='sale'?item.price:item.cost})),posted:Boolean(saved.posted)}
  : {[field]:documentParties[kind]??'',posted:true,paid:0,comment:'',items:[],request_key:crypto.randomUUID()};
 if(documentEditing)for(const item of purchaseDraft.items)if(item.flavors)item.flavors=editableDocumentFlavors(item);
 openModal(saved?`${label} #${saved.id}`:`Создание документа / ${label.toLocaleLowerCase('ru')}`,'',`
  <div class="purchase-layout" data-document-kind="${kind}">
   <aside class="purchase-catalog"><details class="purchase-picker" ${innerWidth>760?'open':''}>
    <summary>Добавить товары</summary>
    <label>Поиск категорий и товаров<input type="search" id="purchase-search" placeholder="Категория или товар…"></label>
    <div id="purchase-catalog-list"></div>
   </details>
   </aside>
   <form id="purchase-form">
    <div class="purchase-actions">
     ${locked?`<span class="badge published">Документ проведён</span><button type="button" class="button primary" data-action="edit-document" data-id="${saved.id}" data-kind="${kind}">Изменить документ</button>`:'<button type="submit" class="button primary">Сохранить</button>'}
     <button type="button" class="button secondary" data-action="purchase-print">Печать</button>
     <span class="muted">${saved?.document_date?formatMeetingDate(saved.document_date):saved?dateTime(saved.created_at):'Новый документ'}</span>
     ${writeoff?'<div class="form-error" role="alert"></div>':''}
    </div>
    <label class="purchase-posted"><input type="checkbox" name="posted" ${purchaseDraft.posted?'checked':''} ${locked?'disabled':''}> Документ проведён</label>
    <div class="purchase-body">
     <h2>${label}${saved?' #'+saved.id:''}</h2>
     <div class="document-header-fields">
      <label>${party}<input name="${field}" ${writeoff?'required':''} maxlength="200" placeholder="${e(documentParties[kind]??placeholder)}" value="${e(purchaseDraft[field])}" ${locked?'readonly':''}></label>
      ${writeoff?'':`<label>Дата документа<input type="date" name="document_date" value="${e(saved?.document_date??documentDay(saved?.created_at))}" ${locked?'readonly':'required'}></label>`}
     </div>
     ${writeoff?'':`<div class="purchase-tabs" role="tablist" aria-label="${label}">
      <button type="button" role="tab" aria-selected="true" data-action="purchase-tab" data-value="items" id="purchase-tab-items" aria-controls="purchase-items-panel">Товары</button>
      <button type="button" role="tab" aria-selected="false" data-action="purchase-tab" data-value="payment" id="purchase-tab-payment" aria-controls="purchase-payment-panel">Счета и оплата</button>
     </div>`}
     <section id="purchase-items-panel" ${writeoff?'aria-label="Товары"':'role="tabpanel" aria-labelledby="purchase-tab-items"'}>
      <label class="sr-only" for="purchase-item-search">Поиск по товарам в документе</label>
      <input type="search" id="purchase-item-search" placeholder="Поиск по товарам в документе">
      <div class="table-scroll"><table class="purchase-items-table">
       <thead><tr><th>№</th><th>Наименование</th><th>Код товара</th><th>Ед. изм.</th><th>Кол-во</th><th>${unit}, ₽</th><th>Итог, ₽</th><th></th></tr></thead>
       <tbody id="purchase-rows"></tbody>
      </table></div>
     </section>
     ${writeoff?'':`<section id="purchase-payment-panel" role="tabpanel" aria-labelledby="purchase-tab-payment" hidden>
      <label>Оплачено, ₽<input name="paid" type="number" min="0" max="100000000" step="1" required value="${purchaseDraft.paid}" ${locked?'readonly':''}></label>
      <p class="muted">${kind==='sale'?'Поступление':'Расход'} записывается на оплаченную сумму.</p>
     </section>`}
     <div class="purchase-totals">
      <div><span>${writeoff?'Стоимость списания':'Итого:'}</span><strong id="purchase-total"></strong></div>
      ${writeoff?'':`<div><span>Оплачено:</span><strong id="purchase-paid"></strong></div>
      <div><span>К оплате:</span><strong id="purchase-due"></strong></div>`}
     </div>
     <label>Комментарий<textarea name="comment" maxlength="2000" rows="4" ${locked?'readonly':''}>${e(purchaseDraft.comment)}</textarea></label>
     <p class="statistics-note">${kind==='purchase'?'При проведении увеличиваются остатки и обновляется закупочная цена товаров.':'При проведении списываются товары со склада.'} Черновик не меняет остатки.</p>
     ${writeoff?'':'<div class="form-error" role="alert"></div>'}
    </div>
   </form>
  </div>`,true);
 $('.modal').classList.add('purchase-modal');renderPurchaseCatalog();renderPurchaseRows();
}
function purchaseLocked(){return !documentEditing;}
function documentProduct(item){
 return state.data.products.find(product=>product.id===item.product_id);
}
function editableDocumentFlavors(item){
 const product=documentProduct(item);
 const saved=new Map((item.flavors??[]).map(row=>[row.name,row]));
 const options=new Map((product?.flavor_options??[]).map(option=>[option.name,option]));
 if(purchaseKind!=='purchase'&&(product?.unassigned_stock>0||saved.has(null)))options.set(null,{name:null});
 for(const flavor of saved.values())if(!options.has(flavor.name))options.set(flavor.name,flavor);
 return [...options.values()].map(({name,markup=0})=>({
  name, quantity:saved.get(name)?.quantity??0, markup, originalMarkup:markup
 }));
}
function renderDocumentFlavors(item, locked){
 const rows=item.flavors??editableDocumentFlavors(item);
 const purchase=purchaseKind==='purchase';
 const canEdit=purchase&&!locked;
 const stockByFlavor=new Map(documentProduct(item)?.flavor_options.map(option=>[option.name,option.stock]));
 return `<tr id="purchase-options-${item.product_id}" class="purchase-options"><td colspan="8"><div class="purchase-options-panel">
  ${rows.length?`<div class="purchase-option-grid ${canEdit?'editable-options':purchase?'':'sale-options'}">
    <strong>Название</strong><strong>Кол-во</strong>${purchase?'<strong>Наценка ±, ₽</strong>':''}${canEdit?'<strong class="sr-only">Действия</strong><span aria-hidden="true"></span>':''}
    ${rows.map((row,index)=>{
     const name=row.name??'Без выбора вкуса';
     return `<span>${e(name)}</span><input type="number" min="0" max="1000000" step="1" value="${row.quantity}" aria-label="Количество: ${e(name)}" data-document-flavor="quantity" data-index="${index}" ${locked?'readonly':''}>
       ${purchase?`<input type="number" min="-100000000" max="100000000" step="1" value="${row.markup}" aria-label="Наценка: ${e(name)}" data-document-flavor="markup" data-index="${index}" ${locked?'readonly':''}>`:''}
       ${canEdit?`<div class="purchase-flavor-actions">
         <button type="button" class="icon-button secondary" data-action="purchase-edit-flavor" data-id="${item.product_id}" data-value="${index}" aria-label="Изменить количество: ${e(name)}">${icon('edit')}</button>
         <button type="button" class="icon-button danger" data-action="purchase-remove-flavor" data-id="${item.product_id}" data-value="${index}" aria-label="Убрать из закупки: ${e(name)}" ${stockByFlavor.has(row.name)&&stockByFlavor.get(row.name)!==0?'disabled':''}>${icon('trash')}</button>
       </div>`:''}`;
    }).join('')}
  </div>`:''}
  ${purchase&&!locked?`<div class="purchase-option-add">
    <label for="new-purchase-flavor">Новый вкус</label><input id="new-purchase-flavor" type="text" maxlength="80">
    <button type="button" class="button secondary" data-action="purchase-add-flavor" data-id="${item.product_id}">${icon('plus')}Добавить</button>
    <button type="button" class="button secondary" data-action="purchase-bulk-flavors" data-id="${item.product_id}">Вставить список</button>
  </div>`:''}
 </div></td></tr>`;
}
function updateDocumentQuantity(item){
 item.quantity=item.flavors.reduce((total, row)=>total+row.quantity,0);
 const quantity=$(`[data-purchase-quantity="${item.product_id}"]`);
 quantity.value=item.quantity;
 quantity.readOnly=true;
 quantity.classList.add('purchase-quantity-total');
 $(`[data-purchase-line="${item.product_id}"]`).textContent=money(item.quantity*item.cost);
 updatePurchaseTotals();
}
function addPurchaseFlavor(id){
 const item=purchaseDraft.items.find(item=>item.product_id===id);
 const input=$('#new-purchase-flavor');
 const name=input.value.trim().normalize('NFC');
 if(!name){input.focus();return;}
 const rows=item.flavors??editableDocumentFlavors(item);
 if(findFlavor(rows,name))throw new Error('Вкус с таким названием уже есть.');
 if(rows.length>=50)throw new Error('Добавьте до 50 вкусов.');
 const option=findFlavor(documentProduct(item)?.flavor_options??[],name);
 item.flavors=[...rows,{...draftFlavor(name,option),quantity:0}];
 item.quantity=item.flavors.reduce((total,row)=>total+row.quantity,0);
 renderPurchaseRows();
 $(`[data-document-flavor="quantity"][data-index="${rows.length}"]`).focus();
}
function bulkPurchaseFlavors(id){
 const currentDraft=purchaseDraft;
 const item=currentDraft.items.find(item=>item.product_id===id);
 if(!item||purchaseKind!=='purchase'||purchaseLocked())return;
 openVariantBulk({
  knownOptions:documentProduct(item)?.flavor_options??[],
  current:item.flavors??editableDocumentFlavors(item),
  save(rows){
   if(purchaseDraft!==currentDraft||!$('#purchase-form'))return;
   item.flavors=rows;
   item.quantity=rows.reduce((total,row)=>total+row.quantity,0);
   renderPurchaseRows();
   return $(`[data-action="purchase-bulk-flavors"][data-id="${id}"]`);
  }
 });
}
function renderPurchaseCatalog(){
 const query=($('#purchase-search')?.value||'').trim().toLocaleLowerCase('ru');
 const writeoff=purchaseKind==='writeoff';
 const all=state.data.products.filter(product=>product.active&&(!writeoff||product.stock>0));
 const directSearch=purchaseCategory===null&&query;
 const list=$('#purchase-catalog-list');
 if(purchaseCategory===null&&!directSearch){
  const categories=[...new Set([...state.data.categories,...all.map(product=>product.category)])];
  const visible=categories.filter(name=>name.toLocaleLowerCase('ru').includes(query)||all.some(product=>product.category===name&&product.name.toLocaleLowerCase('ru').includes(query)));
  list.innerHTML=visible.length?`<h3>Категории</h3>${visible.map(name=>`<button type="button" class="purchase-catalog-item" data-action="purchase-category" data-value="${e(name)}"><strong>${e(name||'Без категории')}</strong><span>${all.filter(product=>product.category===name).length} ${icon('chevron')}</span></button>`).join('')}`:'<p class="muted">Категории не найдены.</p>';
  return;
 }
 const products=all.filter(product=>(directSearch||product.category===purchaseCategory)&&
  [product.name,product.sku].some(value=>(value||'').toLocaleLowerCase('ru').includes(query)));
 const header=directSearch?'<h3>Результаты поиска</h3>':
  `<button type="button" class="text-button purchase-back" data-action="purchase-categories">← Все категории</button><h3>${e(purchaseCategory||'Без категории')}</h3>`;
 list.innerHTML=header+(products.length?products.map(product=>`<button type="button" class="purchase-catalog-item ${purchaseDraft.items.some(item=>item.product_id===product.id)?'selected':''}" data-action="purchase-add" data-id="${product.id}" ${purchaseLocked()?'disabled':''}><strong>${e(product.name)}</strong><span>${money(purchaseKind==='sale'?product.price:product.cost)}<small>${product.stock} шт.</small></span></button>`).join(''):'<p class="muted">Товары не найдены.</p>');
}
function renderPurchaseRows(){
 const query=($('#purchase-item-search')?.value||'').toLocaleLowerCase('ru'),locked=purchaseLocked();
 const writeoff=purchaseKind==='writeoff',unit=stockDocuments[purchaseKind].unit;
 $('#purchase-rows').innerHTML=purchaseDraft.items.map((item,i)=>({item,i})).filter(({item})=>item.name.toLocaleLowerCase('ru').includes(query)).map(({item,i})=>{
  const id=item.product_id;
  const expanded=purchaseOptionsId===id;
  const hasOptions=Boolean(item.flavors)||!locked&&(purchaseKind==='purchase'||documentProduct(item)?.flavor_stock_tracked&&documentProduct(item)?.flavors.length);
  const name=hasOptions?`<button type="button" class="text-button purchase-option-link" data-action="purchase-options" data-id="${id}" aria-expanded="${expanded}">${e(item.name)} ${icon('chevron')}</button>`:`<strong>${e(item.name)}</strong>`;
  return `<tr class="purchase-item-row"><td class="purchase-item-index">${i+1}</td><td class="purchase-item-name">${name}</td><td class="purchase-item-sku">${e(item.sku)}</td><td class="purchase-item-unit">шт.</td>
    <td class="purchase-item-field" data-label="Количество"><input type="number" inputmode="numeric" class="${item.flavors?'purchase-quantity-total':''}" data-purchase-quantity="${id}" aria-label="Количество ${e(item.name)}" min="1" max="1000000" step="1" required value="${item.quantity}" ${locked||item.flavors?'readonly':''}></td>
    <td class="purchase-item-field" data-label="${unit}">${writeoff?money(item.cost):`<input type="number" inputmode="numeric" data-purchase-cost="${id}" aria-label="${unit} ${e(item.name)}" min="0" max="100000000" step="1" required value="${item.cost}" ${locked?'readonly':''}>`}</td>
    <td class="purchase-item-field" data-label="Итого" data-purchase-line="${id}">${money(item.quantity*item.cost)}</td><td class="purchase-item-remove">${locked?'':`<button type="button" class="icon-button danger" data-action="purchase-remove" data-id="${id}" aria-label="Убрать ${e(item.name)}">${icon('close')}</button>`}</td></tr>
    ${expanded&&hasOptions?renderDocumentFlavors(item,locked):''}`;
 }).join('')||'<tr><td colspan="8" class="purchase-empty">Выберите товары из каталога</td></tr>';
 updatePurchaseTotals();
}
function updatePurchaseTotals(){
 const total=purchaseDraft.items.reduce((sum,item)=>sum+item.quantity*item.cost,0);
 $('#purchase-total').textContent=money(total);
 if(purchaseKind==='writeoff')return;
 const paid=Number($('#purchase-form [name=paid]').value)||0;
 $('#purchase-paid').textContent=money(paid);$('#purchase-due').textContent=money(total-paid);
}
function transactionModal(id){const saved=state.data.transactions.find(t=>t.id==='t'+id);openModal(saved?'Изменить операцию':'Новая операция','Запись в журнале операций. Остатки поступают через документы закупки.',`<form id="transaction-form" data-id="${id||''}"><label>Тип операции<select name="type" aria-label="Тип операции"><option value="expense" ${saved?.type==='expense'?'selected':''}>Расход</option><option value="income" ${saved?.type==='income'?'selected':''}>Поступление</option></select></label><label>Описание<input name="description" required maxlength="200" value="${e(saved?.description||'')}"></label><div class="form-grid"><label>Категория<input name="category" value="${e(saved?.category)}" aria-label="Категория" list="transaction-categories" required maxlength="80" placeholder="Аренда"><datalist id="transaction-categories"><option>Аренда</option><option>Доставка</option><option>Реклама</option><option>Прочее</option></datalist></label><label>Сумма, ₽<input name="amount" type="number" min="1" max="100000000" step="1" required value="${saved?.amount||''}"></label></div>${formActions(saved?'Сохранить изменения':'Добавить операцию')}</form>`);}

function exportData(){
 let rows,headers;
 if(state.page==='customers'){headers=['ID','Имя','Телефон','Username','Баланс, ₽','Заказы','Сумма заказов без отменённых','Покупки','Последний заказ','Статус'];rows=customerRows().map(c=>[c.id,c.name,c.phone,c.username,c.balance??0,c.orders_count,c.order_total,c.spent,c.last_order||'',c.banned?'banned':c.status]);}
 else if(state.page==='orders'){headers=['Заказ','Клиент','Стоимость товаров','Рублями','К оплате','Статус','Дата','Доставка','Оплата','Комиссия за перевод'];rows=filtered(state.data.orders,['id','customer_name','username','delivery']).filter(o=>state.filter==='all'||state.filter===o.status).map(o=>[o.id,o.customer_name,o.total,o.balance_spent||0,orderPayable(o),statusLabels[o.status],o.created_at,o.delivery_fee||0,orderPayment(o),o.transfer_fee||0]);}
 else if(state.page==='finance'){headers=['Дата','Документ','Тип','Поставщик / клиент','Статус','Сумма'];rows=filteredOperations().map(row=>[row.document_date??row.created_at,row.description,row.label,row.party,row.status,row.amount]);}
 else {headers=['Название','Категория','Цена','Закупка','Остаток','В архиве'];rows=filtered(state.data.products,['name','category']).filter(p=>(state.category==='all'||p.category===state.category)&&(state.filter==='archived'?!p.active:Boolean(p.active)&&(state.filter==='all'||state.filter==='active'||(state.filter==='low'?p.stock>0&&p.stock<10:state.filter==='out'?p.stock===0:false)))).map(p=>[p.name,p.category,p.price,p.cost,p.stock,!p.active]);}
 const csv='\uFEFF'+[headers,...rows].map(row=>row.map(v=>{let s=String(v??'');if(/^[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';}).join(';')).join('\r\n');
 const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8;'}));const a=document.createElement('a');a.href=url;a.download=`export-${state.page}-${new Date().toISOString().slice(0,10)}.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);toast('Экспорт загружен');
}
async function mutate(path,body,method='PATCH',message='Изменения сохранены'){await api(path,{method,body});await refresh();toast(message);}
async function updateOrderStatus(id,status){
 const messages={accepted:'Заказ принят',completed:'Заказ выполнен',cancelled:'Заказ отклонён'};
 const expected_status=status==='completed'?'accepted':'new';
 try{
  await mutate(`/orders/${id}`,{status,expected_status},'PATCH',messages[status]);
 }catch(error){
  if(error.status===409||error.status===404)await refresh();
  throw error;
 }
}
let menuOpener=null;
function setNavigation(open,opener=null){
 const workspace=$('.workspace');
 if(!workspace)return;
 document.body.classList.toggle('nav-open',open);
 for(const button of $$('[data-action="open-nav"]'))button.setAttribute('aria-expanded',String(open));
 workspace.inert=open;
 if(open){
  menuOpener=opener;
  $('.sidebar-close')?.focus({preventScroll:true});
 }else{
  menuOpener?.focus({preventScroll:true});
  menuOpener=null;
 }
}
document.addEventListener('click',async event=>{
 if(event.target.closest('.sidebar nav a'))setNavigation(false);
 const telegramContact=event.target.closest('a[data-telegram-contact]');
 if(telegramContact&&embeddedAdmin&&typeof window.Telegram?.WebApp?.openTelegramLink==='function'){
  try{
   window.Telegram.WebApp.openTelegramLink(telegramContact.href);
   event.preventDefault();
  }catch{ /* The HTTPS link still works in a browser. */ }
  return;
 }
 if(event.isTrusted && event.target.closest('nav a[href="#orders"], [data-action="notifications"]'))void enableOrderPush(true);
 const row=event.target.closest('[data-product-row]');
 if(row&&!event.target.closest('button,input,select,label,a')){
  $('.product-cell',row)?.focus({preventScroll:true});
  openProductCard(Number(row.dataset.productRow));
  return;
 }
 const el=event.target.closest('[data-action]');if(!el)return;
 const action=el.dataset.action,id=Number(el.dataset.id),value=el.dataset.value;
 if(el.disabled)return;
 try {
  if(action==='delete-product-photo'||action==='primary-product-photo'){const form=$('#product-form');if(form.dataset.photosLoading==='true')return;const index=Number(value);if(action==='delete-product-photo')form._photos.splice(index,1);else form._photos.unshift(...form._photos.splice(index,1));renderProductPhotos(form);}
  else if(action==='remove-banner-photo'){$('#banner-form [name=image]').value='';$('#banner-photo-file').value='';$('#banner-photo-preview').innerHTML=artwork('');}
  else if(action==='toggle-password'){const input=$('input[name=password]');const show=input.type==='password';input.type=show?'text':'password';el.setAttribute('aria-label',show?'Скрыть пароль':'Показать пароль');}
  else if(action==='filter'){state.filter=value;state.pageNumber=1;renderMain();}
  else if(action==='catalog-status'&&value!==state.filter){
   setProductStatus(value);
   $(`[data-action="catalog-status"][data-value="${value}"]`)?.focus({preventScroll:true});
  }
  else if(action==='open-product')openProductCard(id);
  else if(action==='catalog-product-tab'){
   const view=productCard||mobileCatalog;
   const productId=productCard?.id??catalogRoute(location.hash).id;
   const product=state.data.products.find(p=>p.id===productId);
   if(!product||view.tab===value)return;
   view.tab=value;
   const tabs=el.closest('.tg-product-tabs');
   for(const tab of $$('[data-action="catalog-product-tab"]',tabs))tab.setAttribute('aria-pressed',String(tab===el));
   tabs.nextElementSibling.innerHTML=renderProductTab(state.data,product,value,catalogHelpers);
  }
  else if(action==='catalog-photo'){
   (productCard||mobileCatalog).photo+=Number(el.dataset.step);redrawProductCard();
   $('.tg-photo-controls button:not([disabled])')?.focus({preventScroll:true});
  }
  else if(action==='page'||action==='page-next'||action==='page-prev'){state.pageNumber=action==='page'?Number(value):state.pageNumber+(action==='page-next'?1:-1);renderMain();}
  else if(action==='add-product'||action==='edit-product')productModal(id);
  else if(action==='create-document')openModal('Создать','',`<div class="document-actions">
   ${button('document-sale','Продажа','bag','secondary')}
   ${button('document-purchase','Закупка','box','secondary')}
   ${button('document-writeoff','Списание','trash','secondary')}
   ${button('add-product','Создать товар','plus','secondary')}
  </div>`);
  else if(action==='add-customer'||action==='edit-customer')editCustomerModal(id);
  else if(action==='import-customers')customerImportModal();
  else if(action==='toggle-visibility'||action==='archive-product'){
   const p=state.data.products.find(product=>product.id===id);
   if(!p)return;
   el.disabled=true;
   const visibility=action==='toggle-visibility';
   await mutate(`/products/${id}`,visibility?{visible:!p.visible}:{active:!p.active},'PATCH',
    visibility?(p.visible?'Товар скрыт':'Товар виден на витрине'):(p.active?'Товар в архиве':'Товар восстановлен'));
   if(!visibility)state.selected.delete(id);
   redrawProductCard();
  }
  else if(action==='hide-empty-flavor'){
   if(el.disabled)return;
   el.disabled=true;
   try{await api(`/products/${id}/flavors`,{method:'PATCH',body:{name:value}});await refresh();}
   finally{el.disabled=false;}
   redrawProductCard();
   $('#product-variant-name')?.focus({preventScroll:true});
  }
  else if(action==='product-actions')productActionsModal();
  else if(action==='apply-product-action'){
   const buttons=$$('.catalog-bulk-actions button');
   buttons.forEach(button=>{button.disabled=true;});
   try{
    const {updated}=await api('/products/bulk',{method:'PATCH',body:{ids:[...state.selected],action:value}});
    state.selected.clear();
    await refresh();
    closeModal();
    const labels={archive:'В архиве',restore:'Восстановлено',hide:'Скрыто'};
    toast(`${labels[value]}: ${updated}`);
   }finally{
    buttons.forEach(button=>{button.disabled=false;});
   }
  }
  else if(action==='delete-product')deleteRecordsModal('products',[id]);
  else if(action==='delete-selected-products')deleteRecordsModal('products',[...state.selected]);
  else if(action==='manage-categories')manageCategories();
  else if(action==='move-category')moveCategory(Number(value),Number(value)+Number(el.dataset.step));
  else if(action==='operation-detail')operationModal(id);
  else if(action==='delete-category')deleteCategoryModal(value);
  else if(action==='delete-customer')deleteRecordsModal('customers',[id]);
  else if(action==='delete-selected-customers')deleteRecordsModal('customers',[...state.customerSelected]);
  else if(action==='customer-filters')customerFiltersModal();
  else if(action==='reset-customer-filters'){state.customerMinSpent=0;state.customerMinOrders=0;state.filter='all';state.query='';state.pageNumber=1;closeModal();renderMain();}
  else if(action==='product-category'){state.category=value;state.pageNumber=1;renderMain();}
  else if(action==='product-sort-menu')productSortModal();
  else if(action==='product-sort'){state.productSort=value;state.pageNumber=1;closeModal();showSortedProducts();}
  else if(action==='add-category')openModal('Добавить категорию','',`<form id="category-form"><label>Название категории<input name="name" required maxlength="80"></label>${formActions('Добавить категорию')}</form>`);
  else if(action==='add-banner'||action==='edit-banner')bannerModal(id);
  else if(action==='order-detail')orderModal(id);
  else if(action==='decline-order')declineOrderModal(id,el.closest('.order-detail-actions'),Boolean(el.closest('.order-detail-dialog')));
  else if(action==='accept-order'||action==='complete-order'){
   const controls=el.closest('.order-controls');
   const buttons=$$('button',controls);
   for(const button of buttons)button.disabled=true;
   try{
    const status=action==='accept-order'?'accepted':'completed';
    await updateOrderStatus(id,status);
    if(status==='accepted'&&state.page==='orders'&&state.filter==='new'){
     state.filter='accepted';state.pageNumber=1;renderMain();
    }
    if(controls.isConnected&&controls.closest('.order-detail-dialog'))orderModal(id);
   }catch(error){
    if(controls.isConnected&&controls.closest('.order-detail-dialog')&&(error.status===409||error.status===404))closeModal();
    throw error;
   }
   finally{for(const button of buttons)button.disabled=false;}
  }
  else if(action==='customer-detail')customerModal(id);
  else if(action==='customer-balance'){el.disabled=true;try{await customerBalanceModal(id);}finally{if(el.isConnected)el.disabled=false;}}
  else if(action==='statistics-period'&&Object.hasOwn(periods,value)){state.statisticsPeriod=value;renderMain();}
  else if(action==='statistics-measure'){state.statisticsMeasure=value;renderMain();}
  else if(action==='description-inline'){const input=document.getElementById(el.dataset.editor);const start=input.selectionStart,end=input.selectionEnd;if(start===end){toast('Сначала выделите текст');return;}const next=value+input.value.slice(start,end)+value;if(input.value.length-(end-start)+next.length>2000)return;input.setRangeText(next,start,end,'select');input.dispatchEvent(new Event('input',{bubbles:true}));input.focus();}
  else if(action==='description-heading'){const input=document.getElementById(el.dataset.editor);const start=input.value.lastIndexOf('\n',input.selectionStart-1)+1,end=input.value.indexOf('\n',input.selectionEnd);const stop=end<0?input.value.length:end;const line=input.value.slice(start,stop).replace(/^#{2,3} /,'');const next=(value?value+' ':'')+line;if(input.value.length-(stop-start)+next.length>2000)return;input.setRangeText(next,start,stop,'select');input.dispatchEvent(new Event('input',{bubbles:true}));input.focus();}
  else if(action==='add-transaction')transactionModal();
  else if(action==='document-purchase'||action==='purchase-open')purchaseModal(action==='purchase-open'?id:undefined);
  else if(action==='document-sale'||action==='sale-open')purchaseModal(action==='sale-open'?id:undefined,'sale');
  else if(action==='document-writeoff'||action==='writeoff-open')purchaseModal(action==='writeoff-open'?id:undefined,'writeoff');
  else if(action==='edit-document')purchaseModal(id,el.dataset.kind,true);
  else if(action==='edit-operation'){if(Object.hasOwn(stockDocuments,el.dataset.kind))purchaseModal(id,el.dataset.kind,true);else if(el.dataset.kind==='order')orderModal(id);else transactionModal(id);}
  else if(action==='delete-operation')openModal('Удалить операцию?','',`<p>Документ будет удалён из журнала. ${el.dataset.kind==='writeoff'?'Товары из проведённого списания вернутся на склад.':Object.hasOwn(stockDocuments,el.dataset.kind)?'Остатки и оплата будут пересчитаны. Изменение не выполнится, если оно приведёт к отрицательному остатку.':'Запись будет исключена из расчётов.'}</p><form id="operation-delete-form" data-id="${id}" data-kind="${el.dataset.kind}">${formActions('Удалить')}</form>`);
  else if(action==='purchase-category'||action==='purchase-categories'){purchaseCategory=action==='purchase-category'?value:null;$('#purchase-search').value='';renderPurchaseCatalog();}
  else if(action==='purchase-add'){
   if(purchaseLocked())return;
   const p=state.data.products.find(p=>p.id===id);
   let item=purchaseDraft.items.find(i=>i.product_id===id);
   if(item){if(item.flavors)purchaseOptionsId=id;else item.quantity++;}
   else{
    const hasFlavors=p.flavors?.length&&(purchaseKind==='purchase'||p.flavor_stock_tracked);
    item={product_id:id,name:p.name,sku:p.sku,quantity:hasFlavors?0:1,cost:purchaseKind==='sale'?p.price:p.cost};
    if(hasFlavors){item.flavors=editableDocumentFlavors(item);purchaseOptionsId=id;}
    purchaseDraft.items.push(item);
   }
   renderPurchaseRows();
   renderPurchaseCatalog();
  }
  else if(action==='purchase-options'){
   purchaseOptionsId=purchaseOptionsId===id?null:id;
   renderPurchaseRows();
   $(`[data-action="purchase-options"][data-id="${id}"]`).focus({preventScroll:true});
  }
  else if(action==='purchase-add-flavor'){if(!purchaseLocked())addPurchaseFlavor(id);}
  else if(action==='purchase-bulk-flavors')bulkPurchaseFlavors(id);
  else if(action==='purchase-edit-flavor'){
   const input=$(`[data-document-flavor="quantity"][data-index="${Number(value)}"]`);
   input?.focus();input?.select();
  }
  else if(action==='purchase-remove-flavor'){
   if(purchaseLocked()||el.disabled)return;
   const item=purchaseDraft.items.find(row=>row.product_id===id);
   const rows=item.flavors??editableDocumentFlavors(item);
   item.flavors=rows.filter((_,index)=>index!==Number(value));
   item.quantity=item.flavors.reduce((total,row)=>total+row.quantity,0);
   renderPurchaseRows();
   $('#new-purchase-flavor')?.focus({preventScroll:true});
  }
  else if(action==='purchase-remove'){if(purchaseLocked())return;purchaseDraft.items=purchaseDraft.items.filter(i=>i.product_id!==id);renderPurchaseRows();renderPurchaseCatalog();}
  else if(action==='purchase-tab'){for(const tab of ['items','payment']){document.getElementById('purchase-'+tab+'-panel').hidden=tab!==value;document.getElementById('purchase-tab-'+tab).setAttribute('aria-selected',String(tab===value));}}
  else if(action==='purchase-print'){$('#purchase-item-search').value='';renderPurchaseRows();window.print();}
  else if(action==='close-modal')dismissModal();
  else if(action==='backdrop-close'&&event.target===el&&!documentNeedsCloseButton())dismissModal();
  else if(action==='open-nav')setNavigation(true,el);
  else if(action==='close-nav')setNavigation(false);
  else if(action==='content-tab')location.hash=value==='info'?'content':`content?tab=${value}`;
  else if(action==='reload-broadcasts')await loadBroadcasts();
  else if(action==='new-broadcast')openBroadcast();
  else if(action==='export')exportData();
  else if(action==='copy'){await navigator.clipboard.writeText(value);toast('Скопировано');}
  else if(action==='notifications'){if(state.page==='orders'){state.filter='new';state.query='';state.pageNumber=1;renderMain();void syncOrderAlerts();}else{requestedFilter='new';location.hash='orders';}}
  else if(action==='account')openModal('Ваш аккаунт',state.user.username,`<div class="account-options">
   <button class="danger" data-action="logout">${icon('logout')}Выйти из аккаунта${icon('chevron')}</button></div>`);
  else if(action==='telegram-manager-contact'){
   el.disabled=true;
   const telegram=adminTelegram();
   try{telegram?.requestWriteAccess?.(()=>{});}catch { /* The manager can start the bot from its chat. */ }
   await api('/admin-miniapp/manager-contact',{method:'POST',body:{init_data:adminTelegram()?.initData}});
   await refresh();toast('Telegram менеджера сохранён');
  }
  else if(action==='test-order-notification'){
   el.disabled=true;
   try{
    const result=await api('/order-notifications/test',{method:'POST',body:{}});
    const feedback=$('#order-notification-feedback');
    if(feedback){
     feedback.textContent=result.ok?'Проверочное сообщение отправлено.':result.error;
     if(result.botUsername){
      const link=document.createElement('a');
      link.href='https://t.me/'+result.botUsername;link.target='_blank';link.rel='noopener noreferrer';
      link.textContent='@'+result.botUsername;
      feedback.append(' ',link);
     }
    }
   }finally{el.disabled=false;}
  }
  else if(action==='logout'){await api('/auth/logout',{method:'POST',body:{}});if(embeddedAdmin)setEmbeddedSession('');closeModal();state.user=null;state.data=null;renderLogin();}
  else if(action==='toggle-customer'){el.disabled=true;const c=state.data.customers.find(c=>c.id===id);await mutate(`/customers/${id}`,{banned:!c.banned},'PATCH',c.banned?'Клиент разблокирован':'Клиент заблокирован');closeModal();}
  else if(action==='review-publish'||action==='review-hide'){el.disabled=true;await mutate(`/reviews/${id}`,{status:action==='review-publish'?'published':'hidden'});}
  else if(action==='review-delete'){openModal('Удалить отзыв?','Это действие нельзя отменить.',`<p>Отзыв будет удалён вместе с фото и видео.</p><div class="modal-footer"><button class="button secondary" data-action="close-modal">Отмена</button><button class="button danger-solid" data-action="confirm-delete-review" data-id="${id}">${icon('trash')}Удалить</button></div>`);}
  else if(action==='confirm-delete-review'){el.disabled=true;await mutate(`/reviews/${id}`,undefined,'DELETE','Отзыв удалён');closeModal();}
  else if(action==='delete-banner'){openModal('Удалить баннер?','Это действие нельзя отменить.',`<p>Баннер будет удалён из панели и витрины.</p><div class="modal-footer"><button class="button secondary" data-action="close-modal">Отмена</button><button class="button danger-solid" data-action="confirm-delete-banner" data-id="${id}">${icon('trash')}Удалить</button></div>`);}
  else if(action==='confirm-delete-banner'){el.disabled=true;await mutate(`/banners/${id}`,undefined,'DELETE','Баннер удалён');closeModal();}
 }catch(error){el.disabled=false;toast(error.message,true);}
});
document.addEventListener('input',event=>{
 const target=event.target;
 if(target.matches('#bot-texts-form textarea')){
  const counter=$('[data-count-for="'+target.name+'"]',target.closest('.shop-message-field'));
  counter.textContent=`${target.value.length} / ${target.maxLength}`;
 }
 if(target.id==='purchase-search')renderPurchaseCatalog();
 if(target.id==='purchase-item-search')renderPurchaseRows();
 if(target.closest('#purchase-form')&&target.name==='paid')updatePurchaseTotals();
 if(target.dataset.purchaseQuantity||target.dataset.purchaseCost){const id=Number(target.dataset.purchaseQuantity||target.dataset.purchaseCost),item=purchaseDraft.items.find(i=>i.product_id===id);item[target.dataset.purchaseQuantity?'quantity':'cost']=Number(target.value)||0;document.querySelector(`[data-purchase-line="${id}"]`).textContent=money(item.quantity*item.cost);updatePurchaseTotals();}
 if(target.dataset.documentFlavor&&!purchaseLocked()){
  const item=purchaseDraft.items.find(item=>item.product_id===purchaseOptionsId);
  item.flavors??=editableDocumentFlavors(item);
  item.flavors[Number(target.dataset.index)][target.dataset.documentFlavor]=Number(target.value)||0;
  updateDocumentQuantity(item);
 }
 if(event.target.matches('.description-editor textarea'))event.target.closest('.description-editor').querySelector('.description-preview').innerHTML=formattedDescription(event.target.value);
 if(event.target.id==='table-search'){const position=event.target.selectionStart;state.query=event.target.value;state.pageNumber=1;renderMain();const input=$('#table-search');input.focus();try{input.setSelectionRange(position,position);}catch{}}
 if(event.target.id==='tg-catalog-search'){
  mobileCatalog.search=event.target.value;
  $('#tg-catalog-results').innerHTML=renderCatalogResults(state.data,catalogRoute(location.hash),{...mobileCatalog,filter:state.filter,sort:state.productSort},catalogHelpers);
  updateProductSelection();
 }
});
document.addEventListener('change',async event=>{
 const el=event.target;
 const form=el.form;
 if(form?.id==='payment-settings-form'){
  if(el.name==='transfer')$('.shop-commission',form).hidden=!el.checked;
  if(el.name==='mode'){
   $('#commission-value',form).inputMode=el.value==='percent'?'decimal':'numeric';
   $('#commission-unit',form).textContent=el.value==='percent'?'%':'₽';
   $('#commission-description',form).textContent=commissionDescription(el.value);
  }
  $('#commission-value',form).required=form.elements.transfer.checked;
 }
 if(form?.id==='bot-texts-form'&&el.name==='welcomeButton'){
  const fields=$('.shop-welcome-button',form);
  fields.hidden=fields.disabled=!el.checked;
 }
 if(el.id==='statistics-date'){if(/^\d{4}-\d{2}-\d{2}$/.test(el.value)){state.statisticsDate=el.value;renderMain();}return;}
 if(el.id==='statistics-month'){if(/^\d{4}-\d{2}$/.test(el.value)&&Number(el.value.slice(0,4))>0){state.statisticsMonth=el.value;renderMain();}return;}
 if(el.dataset.descriptionColor){const input=document.getElementById(el.dataset.descriptionColor);if(input.selectionStart===input.selectionEnd){toast('Сначала выделите текст описания');return;}const text=input.value.slice(input.selectionStart,input.selectionEnd);const replacement=`[color=${el.value}]${text}[/color]`;if(input.value.length-text.length+replacement.length>2000){toast('Описание слишком длинное',true);return;}input.setRangeText(replacement,input.selectionStart,input.selectionEnd,'select');input.dispatchEvent(new Event('input',{bubbles:true}));input.focus();}
 if(el.id==='product-photo-file'){
  const files=[...el.files];if(!files.length)return;
  const form=el.closest('form'),submit=form.querySelector('[type=submit]'),error=form.querySelector('#photo-error'),progress=form.querySelector('#photo-progress');
  if(form._photos.length+files.length>10){error.textContent='Можно добавить до 10 фотографий.';el.value='';return;}
  submit.disabled=true;el.disabled=true;form.dataset.photosLoading='true';error.textContent='';renderProductPhotos(form);
  try {for(const [index,file] of files.entries()){
    if(!form.isConnected)break;
    progress.textContent=`Загрузка фото ${index+1} из ${files.length}…`;
    const image=await readPhoto(file,true);if(!form.isConnected)break;
    const saved=await api('/images',{method:'POST',body:{image}});
    form._photos.push(saved.image);renderProductPhotos(form);
  }progress.textContent='Фотографии загружены';}
  catch(err){error.textContent=err.message;progress.textContent='';}
  finally {delete form.dataset.photosLoading;submit.disabled=false;el.disabled=false;el.value='';renderProductPhotos(form);}
 }
 if(el.id==='banner-photo-file'){
  if(!el.files.length)return;
  const form=el.closest('form'),submit=form.querySelector('[type=submit]'),error=form.querySelector('#photo-error');
  submit.disabled=true;error.textContent='';
  try {const image=await readPhoto(el.files[0]);form.querySelector('[name=image]').value=image;form.querySelector('#banner-photo-preview').innerHTML=`<img src="${e(image)}" alt="Изображение баннера">`;}
  catch(err){error.textContent=err.message;el.value='';}
  finally {submit.disabled=false;}
 }
 if(el.form?.id==='loyalty-settings-form'&&el.name==='mode'){
  const disabled=el.value==='per_item';
  $('#loyalty-percent-row').hidden=disabled;
  el.form.elements.percent.disabled=disabled;
  el.form.elements.percent.required=!disabled;
 }
 if(el.form?.id==='product-sort-form'&&el.name==='product_id')el.form.elements.sort_order.value=el.selectedOptions[0].dataset.sortOrder;
 if(el.id==='product-status-filter'){
  const wasFocused=document.activeElement===el;
  setProductStatus(el.value);
  if(wasFocused)$('#product-status-filter')?.focus({preventScroll:true});
 }
 if(el.id==='customer-status-filter'){state.filter=el.value;state.pageNumber=1;renderMain();}
 if(el.dataset.customerSelect||el.id==='select-all-customers'){
  const inputs=el.id==='select-all-customers'?$$('[data-customer-select]'):[el];
  for(const input of inputs){
   input.checked=el.checked;
   const id=Number(input.dataset.customerSelect);
   if(input.checked)state.customerSelected.add(id);
   else state.customerSelected.delete(id);
  }
  if(embeddedPhone?.matches)updateMobileCustomerSelection();
  else renderMain();
 }
 if(el.dataset.select||el.id==='select-all'){
  const inputs=el.id==='select-all'?$$('[data-select]'):[el];
  for(const input of inputs){
   input.checked=el.checked;
   const id=Number(input.dataset.select);
   if(input.checked)state.selected.add(id);
   else state.selected.delete(id);
  }
  updateProductSelection();
 }
});
const $$=(selector,root=document)=>[...root.querySelectorAll(selector)];
document.addEventListener('submit',async event=>{
 event.preventDefault();const form=event.target;const fd=new FormData(form);const b=Object.fromEntries(fd);const submit=(form.id==='broadcast-form'&&event.submitter)||$('[type=submit]',form);if(!submit||submit.disabled||form.hasAttribute('aria-busy'))return;submit.disabled=true;const submitHTML=submit.innerHTML;submit.textContent='Сохранение…';form.setAttribute('aria-busy','true');const errorNode=$('.form-error',form);if(errorNode)errorNode.textContent='';
 try {
  if(form.id==='login-form'){
   state.user=await api('/auth/login',{method:'POST',body:b});await refresh();
  }
  else if(form.id==='broadcast-form'){
   if(!form.elements.body.reportValidity())return;
   if(b.photo.size>5*1024*1024)throw new Error('Выберите фото размером до 5 МБ.');
   const image=b.photo.size?await readPhoto(b.photo,true):'';
   if(!form.isConnected)return;
   if(submit.value==='test'){
    await api('/broadcasts/test',{method:'POST',body:{title:b.title,body:b.body,image}});
    toast('Тест отправлен в чат менеджера с ботом витрины');
    return;
   }
   await api('/broadcasts',{method:'POST',body:{audience:b.audience,title:b.title,body:b.body,request_key:b.request_key,image}});
   if(form.isConnected)closeModal();
   void loadBroadcasts();
   toast('Рассылка поставлена в очередь');
  }
  else if(form.id==='loyalty-settings-form'){
   await mutate('/settings/loyalty',{mode:b.mode,percent:b.percent===undefined?(state.data.loyalty||loyaltyDefaults).percent:Number(b.percent),maxSpendPercent:Number(b.maxSpendPercent)});
  }
  else if(form.id==='product-variant-form'){
   await mutate('/products/'+form.dataset.id+'/flavors',{name:b.name},'POST','Вкус добавлен');
   redrawProductCard();
   $('#product-variant-name')?.focus({preventScroll:true});
  }
  else if(form.id==='operation-delete-form'){const kind=form.dataset.kind;const route=stockDocuments[kind]?.route??(kind==='order'?'orders':'transactions');await api(`/${route}/${form.dataset.id}`,{method:'DELETE'});await refresh();closeModal();toast('Операция удалена');}
  else if(form.id==='product-form'){
   for(const key of ['price','cost','stock','cashback_points','sort_order'])if(key in b)b[key]=Number(b[key]);
   b.images=JSON.parse(b.images);
   b.active=fd.has('active');
   const id=Number(form.dataset.id);
   const previous=state.data.products.find(product=>product.id===id);
   if(id)b.visible=fd.has('visible');
   await api(id?`/products/${id}`:'/products',{method:id?'PATCH':'POST',body:b});
   if(b.sort_order!==(previous?.sort_order??100)){state.productSort='manual';state.pageNumber=1;}
   await refresh();
   dismissModal();
   toast(id?'Товар обновлён':'Товар добавлен');
  }
  else if(form.id==='delete-category-form'){await api('/categories',{method:'DELETE',body:b});state.category='all';state.selected.clear();await refresh();closeModal();toast('Категория удалена');}
  else if(form.id==='category-order-form'){await mutate('/categories/order',{names:form._categories},'PATCH','Порядок категорий сохранён');closeModal();}
  else if(form.id==='category-form'){await mutate('/categories',b,'POST','Категория добавлена');closeModal();}
  else if(form.id==='customer-balance-form')await saveCustomerBalance(form,b);
  else if(form.id==='product-sort-form'){
   await api('/products/'+Number(b.product_id),{method:'PATCH',body:{sort_order:Number(b.sort_order)}});
   state.productSort='manual';
   state.pageNumber=1;
   await refresh();
   closeModal();
   showSortedProducts();
   toast('Порядок товаров сохранён');
  }
  else if(form.id==='customer-import-form'){
   if(b.file.size>262144)throw new Error('Выберите TXT-файл до 256 КБ.');
   const text=b.file.size?await b.file.text():b.text;
   if(!form.isConnected)return;
   const result=await api('/customers/import',{method:'POST',body:{text}});
   const feedback=$('[data-import-result]',form);
   feedback.textContent=`Добавлено: ${result.imported}. Уже в базе: ${result.existing}. Дубли в списке: ${result.duplicates}. Пропущено строк: ${result.invalid}.`+
    (result.invalidLines.length?` Номера пропущенных строк: ${result.invalidLines.join(', ')}${result.invalid>result.invalidLines.length?'…':'.'}`:'');
   feedback.hidden=false;
   await refresh();
  }
  else if(form.id==='customer-form'){const id=form.dataset.id;await mutate(id?`/customers/${id}`:'/customers',b,id?'PATCH':'POST',id?'Клиент обновлён':'Клиент добавлен');closeModal();}
  else if(form.id==='customer-filters-form'){state.customerMinSpent=Number(b.minSpent);state.customerMinOrders=Number(b.minOrders);if(b.status)state.filter=b.status;state.pageNumber=1;closeModal();renderMain();}
  else if(form.id==='delete-records-form'){
   const ids=form.dataset.ids.split(',').map(Number);
   if(form.dataset.kind==='products'){
    await api('/products/bulk',{method:'PATCH',body:{ids,action:'delete'}});
    for(const id of ids)state.selected.delete(id);
    const route=catalogRoute(location.hash);
    if(ids.includes(route.id))location.hash=catalogHref({...route,id:0});
   }else{
    for(const id of ids)await api(`/customers/${id}`,{method:'DELETE'});
    state.customerSelected.clear();
   }
   await refresh();closeModal();toast('Удалено');
  }
  else if(form.id==='banner-form'){b.active=fd.has('active');const id=form.dataset.id;await mutate(id?`/banners/${id}`:'/banners',b,id?'PATCH':'POST');closeModal();}
  else if(form.id==='order-form'){
   if(form.hasAttribute('data-quick-action')){
    try{await updateOrderStatus(form.dataset.id,'cancelled');}
    catch(error){
     if(form.isConnected&&(error.status===409||error.status===404))closeModal();
     throw error;
    }
   }else await mutate(`/orders/${form.dataset.id}`,b);
   if(form.isConnected)closeModal();
  }
  else if(form.id==='purchase-form'){
   if(!purchaseDraft.items.length)throw new Error('Добавьте товары в документ.');
   const kind=purchaseKind,{route}=stockDocuments[kind];
   const items=purchaseDraft.items.map(item=>({
    product_id:item.product_id,quantity:item.quantity,[kind==='sale'?'price':'cost']:item.cost,
    flavors:item.flavors?.filter(row=>kind!=='writeoff'||row.quantity!==0).map(row=>({
     name:row.name,quantity:row.quantity,
     markup:kind==='purchase'&&row.markup!==row.originalMarkup?row.markup:undefined
    }))
   }));
   const payload={...purchaseDraft,...b,posted:fd.has('posted'),paid:kind==='writeoff'?0:Number(b.paid),items};
   const saved=await api(purchaseDraft.id?`/${route}/${purchaseDraft.id}`:`/${route}`,{method:purchaseDraft.id?'PATCH':'POST',body:payload});
   await refresh();purchaseModal(saved.id,kind);toast(payload.posted?'Документ проведён':'Черновик сохранён');
  }
  else if(form.id==='transaction-form'){b.amount=Number(b.amount);await mutate(form.dataset.id?`/transactions/${form.dataset.id}`:'/transactions',b,form.dataset.id?'PATCH':'POST','Операция сохранена');closeModal();}
  else if(form.id==='delivery-settings-form'){
   await mutate('/settings/delivery',{fee:Number(b.fee),freeFrom:b.freeFrom===''?null:Number(b.freeFrom)});
  }
  else if(form.id==='shop-form')await mutate('/settings/shop',b);
  else if(form.id==='payment-settings-form'){
   const transfer=fd.has('transfer'), raw=b.value.trim();
   if(transfer&&!/^\d+(?:[.,]\d{1,2})?$/.test(raw))throw new Error('Укажите размер комиссии числом.');
   const {mode,value}=state.data.payment||paymentDefaults;
   await mutate('/settings/payment',{cash:fd.has('cash'),transfer,mode:transfer?b.mode:mode,value:transfer?Number(raw.replace(',','.')):value});
  }
  else if(form.id==='bot-texts-form'){
   b.welcomeButton=fd.has('welcomeButton');
   if(!b.welcomeButton){
    b.welcomeButtonLabel=state.data.texts?.welcomeButtonLabel;
    b.welcomeButtonUrl=state.data.texts?.welcomeButtonUrl;
   }
   await mutate('/settings/texts',b);
  }
  else if(form.id==='referral-form'){b.enabled=fd.has('enabled');await mutate('/settings/referral',b);}
 }catch(error){if(errorNode&&errorNode.isConnected)errorNode.textContent=error.message;else toast(error.message,true);}
 finally{submit.disabled=false;submit.innerHTML=submitHTML;form.removeAttribute('aria-busy');}
});
window.addEventListener('hashchange',event=>{
 const page=pageFromHash();
 const nextPage=nav.some(item=>item[0]===page)?page:'products';
 const insideSettings=nextPage==='content'&&state.page==='content';
 const moveToCatalog=Boolean(embeddedPhone?.matches&&nextPage==='products');
 const insideCatalog=moveToCatalog&&state.page==='products';
 if(embeddedAdmin){
  const before=catalogRoute(new URL(event.oldURL).hash);
  const after=catalogRoute(location.hash);
  if(state.page!==nextPage||before.category!==after.category||before.table!==after.table||before.all!==after.all)mobileCatalog.search='';
  if(before.id!==after.id||before.category!==after.category){
   mobileCatalog.tab='options';mobileCatalog.photo=0;
  }
  if(state.page!==nextPage||before.id!==after.id||before.category!==after.category||before.all!==after.all)window.scrollTo(0,0);
 }
 state.page=nextPage;state.query='';state.category='all';
 if(!insideCatalog){state.filter=requestedFilter||'all';state.selected.clear();}
 requestedFilter=null;state.pageNumber=1;setNavigation(false);closeModal();
 if(state.user&&state.data){
  renderShell();
  if(moveToCatalog)$('#main-content h1[tabindex="-1"]')?.focus({preventScroll:true});
  if(insideSettings)$('[data-action="content-tab"][aria-pressed="true"]')?.focus({preventScroll:true});
 }
});
embeddedPhone?.addEventListener('change',()=>{if(state.user&&state.data){setNavigation(false);renderMain();}});
document.addEventListener('keydown',event=>{
 if(event.key==='Escape'){if($('.modal')){if(!documentNeedsCloseButton())dismissModal();}else setNavigation(false);}
 const modal=$('.modal');
 if(modal&&event.key==='Tab'){const nodes=$$('button:not([disabled]),a[href],input:not([disabled]),select,textarea,[tabindex="0"]',modal).filter(n=>n.offsetParent!==null);const first=nodes[0],last=nodes.at(-1);if(event.shiftKey&&(document.activeElement===first||document.activeElement===modal)){event.preventDefault();last?.focus();}else if(!event.shiftKey&&(document.activeElement===last||document.activeElement===modal)){event.preventDefault();first?.focus();}}
 if(event.key==='/'&&!modal&&!['INPUT','TEXTAREA','SELECT'].includes(document.activeElement.tagName)){event.preventDefault();$('#table-search, #tg-catalog-search')?.focus();}
});
async function init(){
 state.page=pageFromHash()||'products';if(!nav.some(n=>n[0]===state.page))state.page='products';
 try{state.data=await api('/bootstrap');state.user=state.data.user;renderShell();}
 catch(error){
  if(error.status===401){
   if(embeddedAdmin){
    if(!adminTelegram()?.initData)await telegramSdkReady;
    if(adminTelegram()?.initData){
     try{await signInWithTelegram();return;}
     catch(telegramError){renderLogin(telegramError.message);return;}
    }
   }
   renderLogin();
  }else $('#app').innerHTML=`<div class="initial-loading"><h2>Не удалось загрузить магазин</h2><p>${e(error.message)}</p><button class="button primary" data-action="reload">Повторить</button></div>`;
 }
}
document.addEventListener('click',event=>{if(event.target.closest('[data-action=reload]'))init();});
document.addEventListener('visibilitychange',()=>void syncOrderAlerts());
setInterval(syncOrderAlerts,8000);
setInterval(()=>{if(!document.hidden&&state.page==='broadcasts')void loadBroadcasts();},8000);
init();
