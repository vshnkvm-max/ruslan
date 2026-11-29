import { measures, periods, reportToday } from './admin-report.js';
import { currency, escapeHtml, statisticsChart, stockVariants, units } from './admin-report-view.js';

const $ = selector => document.querySelector(selector);
const sections = {analytics:'Аналитика',products:'Товары',journal:'Журнал'};
const journalTypes = {all:'Все операции',purchase:'Закупки',sale:'Продажи',writeoff:'Списания',income:'Поступления',expense:'Расходы'};
const dateTime = new Intl.DateTimeFormat('ru-RU',{
  day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Europe/Moscow'
});
const telegram=window.Telegram?.WebApp;
const state={
  section:'analytics',period:'month',date:reportToday(),measure:'revenue',
  productQuery:'',category:'',journalType:'all',journalQuery:'',
  report:null,products:[],journal:[],loaded:false,request:null,displayedPeriod:null,displayedDate:null
};

function notice(text) {
  const status=$('#report-status');
  status.textContent=text;
  status.hidden=!text;
}

function renderAnalytics() {
  const {metrics,warehouse,orders,labels,buckets}=state.report;
  return `<section class="report-panel">
    <div class="period-switch" role="group" aria-label="Период отчёта">
      ${Object.entries(periods).map(([key,label])=>`<button type="button" data-period="${key}" aria-pressed="${key===state.displayedPeriod}">${label}</button>`).join('')}
    </div>
    <label class="report-date">Дата отчёта<input type="date" id="report-date" value="${state.displayedDate}"></label>
    <div class="measure-grid">
      ${Object.entries(measures).map(([key,label])=>`<button type="button" data-measure="${key}" aria-pressed="${key===state.measure}"><span>${label}</span><strong>${currency(metrics[key])}</strong></button>`).join('')}
    </div>
    ${statisticsChart(buckets.map(bucket=>bucket[state.measure]),labels)}
  </section>
  <section class="report-panel">
    <h2>Заказы</h2>
    <dl class="report-facts"><div><dt>Новые</dt><dd>${units(orders.new)}</dd></div><div><dt>В работе</dt><dd>${units(orders.accepted)}</dd></div></dl>
  </section>
  <section class="report-panel">
    <h2>Оценка склада</h2>
    <dl class="report-facts">
      <div><dt>Количество товара</dt><dd>${units(warehouse.quantity)} шт.</dd></div>
      <div><dt>В розничных ценах</dt><dd>${currency(warehouse.retail)}</dd></div>
      <div><dt>По себестоимости</dt><dd>${currency(warehouse.cost)}</dd></div>
    </dl>
    ${warehouse.missingCost?`<p class="report-note">У ${units(warehouse.missingCost)} позиций с остатком не указана закупочная цена.</p>`:''}
  </section>`;
}

function renderProductRows() {
  const query=state.productQuery.trim().toLocaleLowerCase('ru');
  const items=state.products.filter(product=>(!state.category||product.category===state.category)&&
    (!query||[product.name,product.category].some(text=>text.toLocaleLowerCase('ru').includes(query))));
  $('#report-list').innerHTML=items.map(product=>`<article class="report-panel list-card">
    <div class="list-title">
      <div><h2>${escapeHtml(product.name)}</h2><p>${escapeHtml(product.category)}${product.active?'':' · В архиве'}</p></div>
      <strong class="stock-label">${units(product.stock)} шт.</strong>
    </div>
    <div class="list-price">${currency(product.price)}</div>
    ${stockVariants(product)}
  </article>`).join('') || '<p class="empty-state">Товары не найдены.</p>';
}

function renderJournalRows() {
  const query=state.journalQuery.trim().toLocaleLowerCase('ru');
  const entries=state.journal.filter(entry=>(state.journalType==='all'||entry.type===state.journalType)&&
    (!query||entry.label.toLocaleLowerCase('ru').includes(query)));
  $('#report-list').innerHTML=entries.map(entry=>`<article class="report-panel list-card">
    <div class="list-title">
      <div><h2>${escapeHtml(entry.label)}</h2><p>${dateTime.format(new Date(entry.date))} · ${escapeHtml(entry.status)}</p></div>
      <strong>${currency(entry.total)}</strong>
    </div>
  </article>`).join('') || '<p class="empty-state">Операции не найдены.</p>';
}

function optionsAt(entries,selection) {
  return entries.map(([value,label])=>`<option value="${escapeHtml(value)}"${value===selection?' selected':''}>${escapeHtml(label)}</option>`).join('');
}

function render() {
  if(!state.loaded)return;
  $('#section-title').textContent=sections[state.section];
  for(const tab of $('#report-nav').querySelectorAll('button')) {
    if(tab.dataset.section===state.section)tab.setAttribute('aria-current','page');
    else tab.removeAttribute('aria-current');
  }
  const content=$('#report-content');
  if(state.section==='analytics'){content.innerHTML=renderAnalytics();return;}
  if(state.section==='products'){
    const categories=[...new Set(state.products.map(product=>product.category).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ru'));
    content.innerHTML=`<div class="report-filters">
      <input type="search" id="product-query" aria-label="Поиск товара" placeholder="Поиск товара" value="${escapeHtml(state.productQuery)}">
      <select id="product-category" aria-label="Категория">${optionsAt([['','Все категории'],...categories.map(name=>[name,name])],state.category)}</select>
    </div><div id="report-list"></div>`;
    renderProductRows();
    return;
  }
  content.innerHTML=`<div class="report-filters">
    <input type="search" id="journal-query" aria-label="Поиск операции" placeholder="Поиск по журналу" value="${escapeHtml(state.journalQuery)}">
    <select id="journal-type" aria-label="Вид операции">${optionsAt(Object.entries(journalTypes),state.journalType)}</select>
  </div><div id="report-list"></div>`;
  renderJournalRows();
}

async function load(includeLists=!state.loaded) {
  state.request?.abort();
  const request=new AbortController();
  state.request=request;
  const loading=$('#report-content');
  const {period,date}=state;
  loading.setAttribute('aria-busy','true');
  const timeout=setTimeout(()=>request.abort(),15000);
  try {
    const response=await fetch('/api/admin-miniapp/report',{
      method:'POST',credentials:'omit',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({init_data:telegram.initData,period,date,includeLists}),
      signal:request.signal
    });
    const result=await response.json();
    if(state.request!==request)return;
    if(!response.ok)throw new Error(result.error||'Не удалось загрузить отчёт.');
    state.report=result.report;
    state.displayedPeriod=period;
    state.displayedDate=date;
    if(includeLists){
      state.products=result.products;
      state.journal=result.journal;
      if(!state.products.some(product=>product.category===state.category))state.category='';
    }
    state.loaded=true;
    notice('');
    $('#report-nav').hidden=false;
    render();
  } catch(error) {
    if(state.request!==request)return;
    if(state.loaded){
      state.period=state.displayedPeriod;
      state.date=state.displayedDate;
      render();
    }
    if(error.name==='AbortError'||error instanceof TypeError)notice('Связь прервалась. Нажмите «Обновить».');
    else notice(error.message);
  } finally {
    clearTimeout(timeout);
    if(state.request===request)loading.removeAttribute('aria-busy');
  }
}

$('#report-nav').addEventListener('click',event=>{
  const tab=event.target.closest('[data-section]');
  if(!tab||tab.dataset.section===state.section)return;
  state.section=tab.dataset.section;
  window.scrollTo(0,0);
  render();
});
$('#report-content').addEventListener('click',event=>{
  const period=event.target.closest('[data-period]');
  if(period && period.dataset.period!==state.period){
    state.period=period.dataset.period;
    void load();
  }
  const measure=event.target.closest('[data-measure]');
  if(measure){state.measure=measure.dataset.measure;render();}
});
$('#report-content').addEventListener('input',event=>{
  if(event.target.id==='product-query'){state.productQuery=event.target.value;renderProductRows();}
  if(event.target.id==='journal-query'){state.journalQuery=event.target.value;renderJournalRows();}
});
$('#report-content').addEventListener('change',event=>{
  if(event.target.id==='report-date' && event.target.value){state.date=event.target.value;void load();}
  if(event.target.id==='product-category'){state.category=event.target.value;renderProductRows();}
  if(event.target.id==='journal-type'){state.journalType=event.target.value;renderJournalRows();}
});
$('#reload').addEventListener('click',()=>void load(true));

telegram?.ready?.();
telegram?.expand?.();
try { telegram?.setHeaderColor?.('#111418'); } catch { /* Older clients use the document theme. */ }
if(telegram?.initData){
  $('#reload').hidden=false;
  void load();
} else notice('Откройте отчёты из меню бота в Telegram.');
