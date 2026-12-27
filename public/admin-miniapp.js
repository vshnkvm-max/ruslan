import { measures, periods, reportToday } from './admin-report.js';
import { adminIcon, animateAdmin, currency, escapeHtml, statisticsChart, stockVariants, units } from './admin-report-view.js';
import { createDocumentSheet } from './admin-document-sheet.js';
import { readMiniappSession, saveMiniappSession } from './admin-miniapp-session.js';

const $ = selector => document.querySelector(selector);
const sections = {analytics:'Аналитика',products:'Товары',orders:'Заказы',journal:'Журнал'};
const journalTypes = {all:'Все операции',purchase:'Закупки',sale:'Продажи',writeoff:'Списания',income:'Поступления',expense:'Расходы'};
const orderTabs={new:'Новые',accepted:'В работе',completed:'Готовые',cancelled:'Отменены'};
const orderActions={accepted:'Принять',completed:'Выполнен',cancelled:'Отменить'};
const journalIcons={purchase:'packageIn',sale:'bag',writeoff:'remove',income:'cash',expense:'cash'};
const dateTime = new Intl.DateTimeFormat('ru-RU',{
  day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Europe/Moscow'
});
const journalDay=new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'long',year:'numeric',timeZone:'Europe/Moscow'});
const journalTime=new Intl.DateTimeFormat('ru-RU',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Moscow'});
const telegram=window.Telegram?.WebApp;
let session=readMiniappSession();
const state={
  section:new URLSearchParams(location.search).get('tab')==='orders'?'orders':'analytics',period:'month',date:reportToday(),measure:'revenue',
  productQuery:'',productSort:'manual',category:'',journalType:'all',journalQuery:'',
  report:null,products:[],journal:[],suppliers:[],loaded:false,request:null,displayedPeriod:null,displayedDate:null,
  orderTab:'new',orders:[],counts:{},orderNext:null,orderRequest:null,orderLoaded:false,orderPending:false
};

async function api(route,payload,controller=new AbortController()) {
  const currentSession=session;
  const headers={'Content-Type':'application/json'};
  const login=route==='login'||route==='telegram-login';
  if(!login&&currentSession)headers.Authorization='Bearer '+currentSession;
  const timeout=setTimeout(()=>controller.abort(),15000);
  try {
    const response=await fetch('/api/admin-miniapp/'+route,{
      method:'POST',credentials:'omit',headers,
      body:JSON.stringify(payload),signal:controller.signal
    });
    const result=await response.json();
    if(response.status===401&&!login&&session===currentSession)showLogin(result.error);
    if(!response.ok)throw new Error(result.error||'Не удалось загрузить данные.');
    return result;
  } catch(error) {
    if(error.name==='AbortError'||error instanceof TypeError)throw new Error('Связь прервалась. Повторите действие.',{cause:error});
    throw error;
  } finally {clearTimeout(timeout);}
}
const categories=()=>[...new Set(state.products.map(product=>product.category).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ru'));
const sheet=createDocumentSheet({api,data:()=>({products:state.products,suppliers:state.suppliers,categories:categories()}),afterChange:()=>load(true)});

function notice(text) {
  const status=$('#report-status');
  status.textContent=text;
  status.hidden=!text;
}

function rememberSession(value,remember=true) {
  saveMiniappSession(remember?value:'',session);
  session=value;
}

function showLogin(message='') {
  rememberSession('');
  state.request?.abort();
  state.orderRequest?.abort();
  Object.assign(state,{loaded:false,request:null,orderRequest:null,report:null,products:[],journal:[],suppliers:[],
    orderLoaded:false,orders:[],counts:{},orderNext:null});
  const content=$('#report-content');
  content.replaceChildren();
  content.removeAttribute('aria-busy');
  $('#document-sheet').close();
  $('#report-nav').hidden=true;
  $('#report-header-actions').hidden=true;
  $('#section-title').textContent='Вход в админку';
  $('#admin-login').hidden=false;
  notice(message);
}

function renderAnalytics() {
  const {metrics,warehouse,orders,labels,buckets}=state.report;
  return `<section class="report-panel analytics-overview">
    <div class="period-switch" role="group" aria-label="Период отчёта">
      ${Object.entries(periods).map(([key,label])=>`<button type="button" data-period="${key}" aria-pressed="${key===state.displayedPeriod}">${label}</button>`).join('')}
    </div>
    <div class="overview-top">
      <strong class="overview-value" aria-label="${measures[state.measure]} ${currency(metrics[state.measure])}">${currency(metrics[state.measure])}</strong>
      <label class="report-date"><span class="sr-only">Дата отчёта</span><input type="date" id="report-date" value="${state.displayedDate}"></label>
    </div>
    ${statisticsChart(buckets.map(bucket=>bucket[state.measure]),labels,true)}
    <div class="measure-grid" role="group" aria-label="Показатель на графике">
      ${Object.entries(measures).map(([key,label])=>`<button type="button" data-measure="${key}" aria-pressed="${key===state.measure}"><span>${label}</span><strong>${currency(metrics[key])}</strong></button>`).join('')}
    </div>
  </section>
  <section class="report-panel">
    <div class="panel-heading"><h2>${adminIcon('bag')}Заказы</h2><button type="button" class="quiet-button" data-open-orders aria-label="Открыть заказы">${adminIcon('arrow')}</button></div>
    <dl class="report-facts order-totals"><div><dt>Новые</dt><dd>${units(orders.new)}</dd></div><div><dt>В работе</dt><dd>${units(orders.accepted)}</dd></div></dl>
  </section>
  <section class="report-panel">
    <h2>${adminIcon('box')}Оценка склада</h2>
    <dl class="report-facts">
      <div><dt>Количество товара</dt><dd>${units(warehouse.quantity)} шт.</dd></div>
      <div><dt>В розничных ценах</dt><dd>${currency(warehouse.retail)}</dd></div>
      <div><dt>По себестоимости</dt><dd>${currency(warehouse.cost)}</dd></div>
    </dl>
    ${warehouse.missingCost?`<p class="report-note">У ${units(warehouse.missingCost)} позиций с остатком не указана закупочная цена.</p>`:''}
  </section>`;
}

function animateChart() {
  animateAdmin($('.chart-line'),[{strokeDasharray:'1',strokeDashoffset:'1'},{strokeDasharray:'1',strokeDashoffset:'0'}],420);
  animateAdmin($('.chart-area'),[{opacity:0},{opacity:1}],380);
}

function renderProductRows() {
  const query=state.productQuery.trim().toLocaleLowerCase('ru');
  const items=state.products.filter(product=>(!state.category||product.category===state.category)&&
    (!query||[product.name,product.category].some(text=>text.toLocaleLowerCase('ru').includes(query))));
  if(state.productSort==='name')items.sort((a,b)=>a.name.localeCompare(b.name,'ru'));
  if(state.productSort==='price')items.sort((a,b)=>a.price-b.price);
  $('#report-list').innerHTML=items.length?`<div class="record-group">${items.map(product=>`<article class="list-card catalog-row">
    <div class="list-title">
      <span class="record-icon">${adminIcon('box')}</span>
      <div class="record-body"><h2>${escapeHtml(product.name)}</h2><p>${currency(product.price)}${product.category?' · '+escapeHtml(product.category):''}${product.active?'':' · В архиве'}</p></div>
      <strong class="stock-label">${units(product.stock)} <small>шт.</small></strong>
    </div>
    ${stockVariants(product)}
  </article>`).join('')}</div>`:'<p class="empty-state">Товары не найдены.</p>';
}

function renderJournalRows() {
  const query=state.journalQuery.trim().toLocaleLowerCase('ru');
  const entries=state.journal.filter(entry=>(state.journalType==='all'||entry.type===state.journalType)&&
    (!query||[entry.label,entry.party].some(value=>value?.toLocaleLowerCase('ru').includes(query))));
  const groups=new Map();
  for(const entry of entries){
    const day=journalDay.format(new Date(entry.date));
    if(!groups.has(day))groups.set(day,[]);
    groups.get(day).push(entry);
  }
  $('#report-list').innerHTML=[...groups].map(([day,rows])=>`<section class="journal-day"><h2>${day}</h2>
    <div class="record-group">${rows.map(entry=>`<article class="list-card journal-row">
    <div class="list-title">
      <span class="record-icon" data-type="${entry.type}">${adminIcon(journalIcons[entry.type])}</span>
      <div class="record-body"><h3>${entry.document_id?`<button type="button" class="journal-link" data-document="${entry.document_id}" data-kind="${entry.type}">${escapeHtml(entry.label)}${adminIcon('arrow')}</button>`:escapeHtml(entry.label)}</h3>
        <p>${entry.document_date?'':journalTime.format(new Date(entry.date))+' · '}${escapeHtml(entry.status)}</p>
        ${entry.party?`<p>${escapeHtml(entry.party)}</p>`:''}</div>
      <strong>${currency(entry.total)}</strong>
    </div>
  </article>`).join('')}</div></section>`).join('')||'<p class="empty-state">Операции не найдены.</p>';
}

function orderCard(order) {
  const username=String(order.username??'').replace(/^@/,'');
  const hasUsername=/^[a-z0-9_]{1,32}$/i.test(username);
  const userUrl=hasUsername?'https://t.me/'+username:
    Number.isSafeInteger(order.telegram_id)&&order.telegram_id>0?'tg://user?id='+order.telegram_id:'';
  const actions=order.status==='new'?['accepted','cancelled']:order.status==='accepted'?['completed']:[];
  const meeting=order.meeting_date?.split('-').reverse().join('.');
  return `<article class="report-panel order-card" data-order="${order.id}" data-status="${order.status}">
    <div class="order-heading">
      <span class="record-icon">${adminIcon('person')}</span>
      <div class="order-buyer"><span class="order-number">#${order.id}</span><h2>${escapeHtml(order.name)}</h2>
      ${userUrl?`<a class="order-chat" href="${userUrl}">${hasUsername?'@'+escapeHtml(username):'Написать в Telegram'}</a>`:''}</div>
      <time datetime="${escapeHtml(order.created_at)}">${dateTime.format(new Date(order.created_at))}</time>
    </div>
    <ul class="order-items" aria-label="Состав заказа">${order.items.map(item=>`<li><span>${escapeHtml(item.name)} <small>× ${units(item.quantity)}</small></span>
      <strong>${currency(item.price*item.quantity)}</strong></li>`).join('')||'<li class="report-note">Состав заказа не указан.</li>'}</ul>
    <div class="order-receiving"><span class="record-icon">${adminIcon('map')}</span><div><strong>${escapeHtml(order.delivery||'Получение не указано')}</strong>
      ${order.address?`<span>${escapeHtml(order.address)}</span>`:''}
      ${meeting?`<span>Дата встречи ${escapeHtml(meeting)}</span>`:''}</div></div>
    <div class="document-total"><span>Итого</span><strong>${currency(order.total)}</strong></div>
    ${actions.length?`<div class="order-actions">${actions.map(status=>`<button type="button" class="${status==='cancelled'?'admin-danger':'admin-primary'}"
      data-order-status="${status}" data-from="${order.status}" ${state.orderPending?'disabled':''}>${orderActions[status]}</button>`).join('')}</div>`:''}
  </article>`;
}

function renderOrders() {
  $('#report-content').innerHTML=`<div class="order-tabs" role="group" aria-label="Статус заказа">
      ${Object.entries(orderTabs).map(([key,label])=>`<button type="button" aria-pressed="${state.orderTab===key}" data-order-tab="${key}">${label}${state.counts[key]?` <span>${units(state.counts[key])}</span>`:''}</button>`).join('')}
    </div>
    <div id="order-list">${state.orders.map(orderCard).join('')||`<p class="empty-state">${state.orderLoaded?'Заказов с этим статусом нет.':'Загрузка заказов…'}</p>`}</div>
    ${state.orderNext?`<button type="button" id="more-orders" class="admin-secondary">Показать ещё</button>`:''}`;
}

async function loadOrders({more=false,quiet=false}={}) {
  if(!state.loaded||state.orderPending)return;
  if(quiet&&(state.orderRequest||state.orders.length>40))return;
  state.orderRequest?.abort();
  const request=new AbortController();
  state.orderRequest=request;
  const status=state.orderTab;
  try {
    const result=await api('orders',{status,before_id:more?state.orderNext:undefined},request);
    if(state.orderRequest!==request)return;
    const orders=more?[...state.orders,...result.orders]:result.orders;
    const entering=!state.orderLoaded;
    const changed=entering||JSON.stringify(state.orders)!==JSON.stringify(orders)||JSON.stringify(state.counts)!==JSON.stringify(result.counts);
    state.orders=orders;state.counts=result.counts;state.orderNext=result.next;state.orderLoaded=true;
    if(state.section==='orders'&&changed){
      renderOrders();
      if(entering)animateAdmin($('#order-list'),[{opacity:.4,transform:'translateY(5px)'},{opacity:1,transform:'translateY(0)'}]);
    }
    if(state.section==='orders')notice('');
  } catch(error) {
    if(state.orderRequest===request&&state.section==='orders'&&!quiet)notice(error.message);
  } finally {if(state.orderRequest===request)state.orderRequest=null;}
}

async function changeOrder(button) {
  if(state.orderPending)return;
  const id=Number(button.closest('[data-order]').dataset.order),{from,orderStatus:status}=button.dataset;
  if(status==='cancelled'&&!window.confirm('Отменить заказ #'+id+'?'))return;
  state.orderRequest?.abort();state.orderRequest=null;
  state.orderPending=true;
  const buttons=[...document.querySelectorAll('[data-order-status]')];
  buttons.forEach(control=>{control.disabled=true;});
  let errorMessage='';
  try {await api('action',{action:'order',payload:{id,from,status}});}
  catch(error) {errorMessage=error.message;}
  finally {
    state.orderPending=false;
    document.querySelectorAll('[data-order-status]').forEach(control=>{control.disabled=false;});
  }
  if(errorMessage)await loadOrders();
  else await load(true);
  if(errorMessage&&state.section==='orders')notice(errorMessage);
}

function optionsAt(entries,selection) {
  return entries.map(([value,label])=>`<option value="${escapeHtml(value)}"${value===selection?' selected':''}>${escapeHtml(label)}</option>`).join('');
}

function searchField(id,label,placeholder,value){
  return `<div class="report-search">${adminIcon('search')}
    <input type="search" id="${id}" aria-label="${label}" placeholder="${placeholder}" value="${escapeHtml(value)}">
  </div>`;
}

function render() {
  if(!state.loaded)return;
  $('#section-title').textContent=sections[state.section];
  $('#report-nav').dataset.active=state.section;
  for(const tab of $('#report-nav').querySelectorAll('[data-section]')) {
    if(tab.dataset.section===state.section)tab.setAttribute('aria-current','page');
    else tab.removeAttribute('aria-current');
  }
  const content=$('#report-content');
  if(state.section==='analytics'){content.innerHTML=renderAnalytics();return;}
  if(state.section==='orders'){renderOrders();return;}
  if(state.section==='products'){
    content.innerHTML=`<div class="report-filters">
      ${searchField('product-query','Поиск товара','Поиск товара',state.productQuery)}
      <select id="product-category" aria-label="Категория">${optionsAt([['','Все категории'],...categories().map(name=>[name,name])],state.category)}</select>
    </div>
    <details class="compact-product-sort">
     <summary>Сортировка товаров</summary>
     <label>Порядок списка<select id="product-sort">${optionsAt([['manual','По позиции'],['name','По названию'],['price','По цене']],state.productSort)}</select></label>
     ${state.products.length?`<form id="product-position" class="sheet-form">
      <label>Товар<select name="product_id">${state.products.map(product=>`<option value="${product.id}" data-sort-order="${product.sort_order}">${escapeHtml(product.name)}</option>`).join('')}</select></label>
      <label>Позиция в каталоге<input name="sort_order" type="number" min="0" max="1000000" step="1" value="${state.products[0].sort_order}" required></label>
      <button type="submit" class="admin-secondary">Сохранить порядок</button>
     </form>`:''}
    </details><div id="report-list"></div>`;
    renderProductRows();
    return;
  }
  content.innerHTML=`<div class="report-filters">
    ${searchField('journal-query','Поиск операции','Поиск по журналу',state.journalQuery)}
    <select id="journal-type" aria-label="Вид операции">${optionsAt(Object.entries(journalTypes),state.journalType)}</select>
  </div><div id="report-list"></div>`;
  renderJournalRows();
}

async function load(includeLists=!state.loaded) {
  if(!session)return;
  state.request?.abort();
  const request=new AbortController();
  state.request=request;
  const loading=$('#report-content');
  const {period,date}=state;
  loading.setAttribute('aria-busy','true');
  try {
    const result=await api('report',{period,date,includeLists},request);
    if(state.request!==request)return;
    const firstLoad=!state.loaded;
    const chartChanged=firstLoad||state.displayedPeriod!==period||state.displayedDate!==date;
    const active=document.activeElement;
    if(!includeLists&&!chartChanged&&JSON.stringify(result.report)===JSON.stringify(state.report)){
      if(state.section==='analytics')notice('');
      return;
    }
    state.report=result.report;
    state.displayedPeriod=period;
    state.displayedDate=date;
    if(includeLists){
      state.products=result.products;
      state.journal=result.journal;
      state.suppliers=result.suppliers;
      if(!state.products.some(product=>product.category===state.category))state.category='';
    }
    state.loaded=true;
    notice('');
    $('#admin-login').hidden=true;
    $('#report-nav').hidden=false;
    render();
    if(firstLoad)animateAdmin(loading,[{opacity:0,transform:'translateY(8px)'},{opacity:1,transform:'translateY(0)'}]);
    if(state.section==='analytics'&&chartChanged){
      animateChart();
      if(active?.dataset.period)loading.querySelector(`[data-period="${period}"]`)?.focus({preventScroll:true});
    }
    if(state.section==='orders')void loadOrders();
  } catch(error) {
    if(state.request!==request)return;
    if(state.loaded){
      state.period=state.displayedPeriod;
      state.date=state.displayedDate;
      render();
    }
    notice(error.message);
  } finally {
    if(state.request===request)loading.removeAttribute('aria-busy');
  }
}

function showSection(section) {
  if(section===state.section)return;
  const tabs=Object.keys(sections);
  const offset=tabs.indexOf(section)>tabs.indexOf(state.section)?8:-8;
  state.section=section;
  window.scrollTo(0,0);
  render();
  animateAdmin($('#report-content'),[{opacity:.35,transform:`translateX(${offset}px)`},{opacity:1,transform:'translateX(0)'}]);
  if(section==='orders')void loadOrders();
  if(section==='analytics'){animateChart();void load(false);}
}
$('#report-nav').addEventListener('click',event=>{
  const tab=event.target.closest('[data-section]');
  if(tab)showSection(tab.dataset.section);
});
$('#new-document').addEventListener('click',()=>sheet.showMenu());
$('#report-content').addEventListener('click',event=>{
  const period=event.target.closest('[data-period]');
  if(period && period.dataset.period!==state.period){
    state.period=period.dataset.period;
    void load();
  }
  const measure=event.target.closest('[data-measure]');
  if(measure&&state.measure!==measure.dataset.measure){
    state.measure=measure.dataset.measure;
    render();
    if(event.detail===0)$('#report-content').querySelector(`[data-measure="${state.measure}"]`)?.focus({preventScroll:true});
    animateChart();
  }
  if(event.target.closest('[data-open-orders]'))showSection('orders');
  const orderTab=event.target.closest('[data-order-tab]');
  if(orderTab&&orderTab.dataset.orderTab!==state.orderTab){
    state.orderTab=orderTab.dataset.orderTab;state.orders=[];state.orderNext=null;state.orderLoaded=false;
    renderOrders();void loadOrders();
  }
  const status=event.target.closest('[data-order-status]');
  if(status)void changeOrder(status);
  if(event.target.closest('#more-orders'))void loadOrders({more:true});
  const document=event.target.closest('[data-document]');
  if(document)void sheet.showDocument(document.dataset.kind,Number(document.dataset.document));
  const chat=event.target.closest('.order-chat');
  if(chat?.href.startsWith('https://t.me/')&&telegram?.openTelegramLink){
    try {telegram.openTelegramLink(chat.href);event.preventDefault();} catch { /* The link still opens normally. */ }
  }
});
$('#report-content').addEventListener('input',event=>{
  if(event.target.id==='product-query'){state.productQuery=event.target.value;renderProductRows();}
  if(event.target.id==='journal-query'){state.journalQuery=event.target.value;renderJournalRows();}
});
$('#report-content').addEventListener('change',event=>{
  if(event.target.id==='report-date' && event.target.value){state.date=event.target.value;void load();}
  if(event.target.id==='product-sort'){state.productSort=event.target.value;renderProductRows();}
  if(event.target.name==='product_id'&&event.target.form?.id==='product-position'){
    event.target.form.elements.sort_order.value=event.target.selectedOptions[0].dataset.sortOrder;
  }
  if(event.target.id==='product-category'){state.category=event.target.value;renderProductRows();}
  if(event.target.id==='journal-type'){state.journalType=event.target.value;renderJournalRows();}
});
$('#report-content').addEventListener('submit',async event=>{
  const form=event.target;
  if(form.id!=='product-position')return;
  event.preventDefault();
  const submit=event.submitter;
  if(submit.disabled)return;
  submit.disabled=true;
  notice('');
  try{
    await api('action',{action:'product-sort',payload:{
      id:Number(form.elements.product_id.value),sort_order:Number(form.elements.sort_order.value)
    }});
    state.productSort='manual';
    await load(true);
  }catch(error){notice(error.message);}
  finally{submit.disabled=false;}
});
$('#reload').addEventListener('click',()=>void load(true));
$('#admin-login').addEventListener('submit',async event=>{
  event.preventDefault();
  const form=event.currentTarget;
  const button=form.querySelector('button');
  if(button.disabled)return;
  const credentials=Object.fromEntries(new FormData(form));
  button.disabled=true;
  notice('');
  try {
    const result=await api('login',credentials);
    rememberSession(result.session);
    form.reset();
    $('#report-header-actions').hidden=false;
    await load(true);
  }catch(error) {notice(error.message);}
  finally {button.disabled=false;}
});
$('#logout').addEventListener('click',async event=>{
  const button=event.currentTarget;
  button.disabled=true;
  try {
    await api('logout',{});
    showLogin();
  }catch(error) {if(session)notice(error.message);}
  finally {button.disabled=false;}
});
setInterval(()=>{if(state.section==='orders'&&!document.hidden)void loadOrders({quiet:true});},10000);
document.addEventListener('visibilitychange',()=>{
  if(!document.hidden&&state.section==='orders')void loadOrders({quiet:true});
});

telegram?.ready?.();
telegram?.expand?.();
try { telegram?.setHeaderColor?.('#101216'); } catch { /* Older clients use the document theme. */ }
async function restoreSession(){
  if(session){
    $('#report-header-actions').hidden=false;
    notice('Загрузка панели…');
    await load();
    if(session)return;
  }
  if(!telegram?.initData){showLogin();return;}
  try{
    const result=await api('telegram-login',{init_data:telegram.initData});
    rememberSession(result.session,false);
    $('#report-header-actions').hidden=false;
    await load();
  }catch(error){showLogin(error.message);}
}
void restoreSession();
