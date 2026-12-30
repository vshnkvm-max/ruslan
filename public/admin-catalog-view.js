import { loyaltyDefaults, orderCashback } from './checkout-loyalty.js';
import { currency, escapeHtml as e, units } from './admin-report-view.js';

const itemCount = new Intl.PluralRules('ru-RU');
const countLabel = count => units(count)+' '+({one:'товар',few:'товара',many:'товаров'}[itemCount.select(count)]??'товара');
const operationDate = new Intl.DateTimeFormat('ru-RU',{dateStyle:'medium',timeStyle:'short'});
const manualOrder=(a,b)=>a.sort_order-b.sort_order||b.id-a.id;
const nameOrder=(a,b)=>a.name.localeCompare(b.name,'ru');
const priceOrder=(a,b)=>a.price-b.price;
export const catalogSortModes=[
  {id:'manual',label:'Ручной порядок',compare:manualOrder},
  {id:'name',label:'Название · А–Я',compare:nameOrder},
  {id:'name-desc',label:'Название · Я–А',compare:(a,b)=>nameOrder(b,a)},
  {id:'price',label:'Цена · сначала дешевле',compare:priceOrder},
  {id:'price-desc',label:'Цена · сначала дороже',compare:(a,b)=>priceOrder(b,a)}
];

export function sortCatalogProducts(products,mode) {
  const sort=catalogSortModes.find(item=>item.id===mode)??catalogSortModes[0];
  return products.sort((a,b)=>sort.compare(a,b)||manualOrder(a,b));
}

export function catalogRoute(hash) {
  const [page,query]=hash.replace(/^#/,'').split('?',2);
  if(page!=='products')return {category:null,id:0,table:false,all:false};
  const params=new URLSearchParams(query);
  const id=Number(params.get('item'));
  return {category:params.get('category'),id:Number.isSafeInteger(id)&&id>0?id:0,table:params.get('view')==='table',all:params.get('view')==='all'};
}

export function catalogHref({category=null,all=false,id=0}={}) {
  const params=new URLSearchParams();
  if(category!==null)params.set('category',category);
  if(all)params.set('view','all');
  if(id)params.set('item',id);
  return '#products'+(params.size?'?'+params:'');
}

const categoryName = name => name||'Без категории';

function productHistory(data,id) {
  const sources=[
    [data.purchases,'Закупка',1],
    [data.sales,'Продажа',-1],
    [data.writeoffs,'Списание',-1],
    [data.orders.filter(order=>order.status==='completed'),'Заказ',-1]
  ];
  return sources.flatMap(([docs,label,direction])=>(docs??[]).flatMap(doc=>{
    if(doc.posted===0||doc.posted===false)return [];
    const quantity=doc.items.reduce((sum,item)=>sum+(item.product_id===id?item.quantity:0),0);
    if(!quantity)return [];
    const date=new Date(doc.posted_at||doc.completed_at||doc.created_at);
    if(!Number.isFinite(date.getTime()))return [];
    return [{label:label+' №'+doc.id,date,quantity,direction}];
  })).sort((a,b)=>b.date-a.date);
}

export function renderCatalogResults(data,route,view,{icon,artwork,selection}) {
  const available=data.products.filter(product=>view.filter==='archived'?!product.active:product.active);
  const query=view.search.trim().toLocaleLowerCase('ru');
  if(route.category===null&&!route.all&&!query&&view.filter!=='archived'){
    const categories=new Map(data.categories.map(name=>[name,0]));
    for(const product of available)categories.set(product.category,(categories.get(product.category)??0)+1);
    // Keep an uncategorized group below the configured categories.
    const groups=[...categories].sort(([a],[b])=>Number(!a)-Number(!b));
    return groups.length?`<ul class="tg-catalog-groups" aria-label="Категории товаров">
      ${available.length?`<li><a class="tg-catalog-row" href="${catalogHref({all:true})}">
        <span class="tg-catalog-thumbnail">${icon('box')}</span>
        <span class="tg-catalog-label"><strong>Все товары</strong><small>${countLabel(available.length)}</small></span>
        ${icon('chevron','tg-catalog-chevron')}
      </a></li>`:''}
      ${groups.map(([category,count])=>`
      <li><a class="tg-catalog-row" href="${e(catalogHref({category}))}">
        <span class="tg-catalog-thumbnail">${icon('folder')}</span>
        <span class="tg-catalog-label"><strong>${e(categoryName(category))}</strong><small>${countLabel(count)}</small></span>
        ${icon('chevron','tg-catalog-chevron')}
      </a></li>`).join('')}</ul>`:'<p class="tg-catalog-empty">Товаров пока нет.</p>';
  }
  const products=available.filter(product=>(route.category===null||product.category===route.category)&&
    (!query||[product.name,product.sku,product.category].some(value=>(value??'').toLocaleLowerCase('ru').includes(query))));
  sortCatalogProducts(products,view.sort);
  if(!products.length){
    const message=query?'По этому запросу ничего не найдено.':view.filter==='archived'?'В архиве пока пусто.':route.category!==null?'В категории пока нет товаров.':'Товаров пока нет.';
    return `<p class="tg-catalog-empty">${message}</p>`;
  }
  const checkmark=`<span class="tg-catalog-check" aria-hidden="true">${icon('check')}</span>`;
  return `<label class="tg-select-all"><input type="checkbox" id="select-all">${checkmark}Выбрать все</label>
    <ul class="tg-catalog-products" aria-label="Товары">${products.map(product=>`
    <li><label class="tg-select-row">${selection(product)}${checkmark}</label><a class="tg-catalog-row" href="${e(catalogHref({...route,id:product.id}))}">
      <span class="tg-catalog-thumbnail">${artwork(product.image)}</span>
      <span class="tg-catalog-label"><strong>${e(product.name)}</strong><small>${currency(product.price)}${!product.active?' · В архиве':!product.visible?' · Скрыт':''}</small></span>
      <span class="tg-catalog-stock ${product.stock?'':'out'}">${units(product.stock)} шт.</span>
      ${icon('chevron','tg-catalog-chevron')}
    </a></li>`).join('')}</ul>`;
}

function renderOptions(product,{icon}) {
  const variants=product.flavor_options??[];
  const items=variants.length
    ? [...variants,...(product.unassigned_stock>0?[{name:'Без варианта',stock:product.unassigned_stock}]:[])]
    : [{name:'Общий остаток',stock:product.stock}];
  return `<ul class="tg-product-facts">${items.map((item,index)=>{
    const {name,stock}=item;
    const visible=item.visible!==false;
    return `<li>
      ${index<variants.length?`<button type="button" class="tg-option-toggle" data-action="toggle-flavor-visibility" data-id="${product.id}" data-value="${e(name)}" aria-label="Видимость: ${e(name)}" aria-pressed="${visible}" title="${visible?'Скрыть':'Показать'}">
        <span class="tg-option-status ${visible?'available':'out'}" aria-hidden="true">${icon(visible?'check':'close')}</span>
      </button>`:''}
      <span>${e(name)}${!visible?'<small>Скрыт вручную</small>':stock===0&&index<variants.length?'<small>Скрыт на витрине · нет остатка</small>':''}</span>
      <strong>${stock===null?'—':units(stock)+' шт.'}</strong>
      ${index<variants.length?`<button type="button" class="icon-button danger product-variant-remove" data-action="delete-product-variant"
        data-id="${product.id}" data-value="${e(name)}" aria-label="Удалить вариант: ${e(name)}">${icon('close')}</button>`:''}
    </li>`;
  }).join('')}</ul>
    ${variants.length&&!product.flavor_stock_tracked?`<p class="tg-catalog-note">Остаток ведётся по товару целиком: ${units(product.stock)} шт.</p>`:''}
    <form class="product-variant-add" id="product-variant-form" data-id="${product.id}">
      <label class="sr-only" for="product-variant-name">Название варианта</label>
      <input id="product-variant-name" name="name" type="text" maxlength="80" placeholder="Название варианта" required>
      <button type="submit" class="button secondary" aria-label="Добавить вариант">${icon('plus')}</button>
      <p class="form-error" role="alert"></p>
    </form>`;
}

function renderReviews(data,product) {
  const reviews=data.reviews.filter(review=>review.product_id===product.id&&review.status==='published');
  if(!reviews.length)return '<p class="tg-catalog-empty">У товара пока нет опубликованных отзывов.</p>';
  return `<ul class="tg-product-facts tg-product-reviews">${reviews.map(review=>`<li>
    <b>${e(review.customer_name)}</b><strong aria-label="Оценка ${e(review.rating)} из 5">★ ${e(review.rating)}</strong>
    <p>${e(review.text)}</p></li>`).join('')}</ul>`;
}

function renderHistory(data,id) {
  const entries=productHistory(data,id);
  if(!entries.length)return '<p class="tg-catalog-empty">История по этому товару пока пуста.</p>';
  return `<ul class="tg-product-facts tg-product-history">${entries.map(entry=>`
    <li><span><b>${entry.label}</b><time datetime="${entry.date.toISOString()}">${operationDate.format(entry.date)}</time></span>
      <strong class="${entry.direction>0?'incoming':''}">${entry.direction>0?'+':'−'}${units(entry.quantity)} шт.</strong>
    </li>`).join('')}</ul>`;
}

export function renderProductTab(data,product,tab,{icon}) {
  if(tab==='history')return renderHistory(data,product.id);
  if(tab==='reviews')return renderReviews(data,product);
  return renderOptions(product,{icon});
}

export function renderProductDetails(data,product,view,{icon,artwork},showHeading=true) {
  const photos=product.images?.length?product.images:[product.image];
  const index=Math.max(0,Math.min(view.photo,photos.length-1));
  const created=product.created_at&&new Date(product.created_at);
  const tabs=[['options','Опции'],['reviews','Отзывы'],['history','История']];
  return `<div class="catalog-product-actions" role="group" aria-label="Действия с товаром">
      <button type="button" class="button primary" data-action="edit-product" data-id="${product.id}">${icon('edit')}Редактировать</button>
      <button type="button" class="button secondary" data-action="archive-product" data-id="${product.id}">${icon('box')}${product.active?'В архив':'Восстановить'}</button>
      <button type="button" class="button secondary" data-action="toggle-visibility" data-id="${product.id}" ${!product.visible&&!product.stock?'disabled':''}>${icon('eye')}${product.visible?'Скрыть':'Показать'}</button>
      <button type="button" class="button secondary danger" data-action="delete-product" data-id="${product.id}">${icon('trash')}Удалить</button>
    </div>
    <header class="tg-product-hero">
      <div class="tg-product-photo">
        ${artwork(photos[index],true)}
        ${photos.length>1?`<div class="tg-photo-controls">
          <button type="button" class="icon-button" data-action="catalog-photo" data-step="-1" aria-label="Предыдущее фото" ${index===0?'disabled':''}>${icon('back')}</button>
          <span>${index+1} / ${photos.length}</span>
          <button type="button" class="icon-button" data-action="catalog-photo" data-step="1" aria-label="Следующее фото" ${index===photos.length-1?'disabled':''}>${icon('chevron')}</button>
        </div>`:''}
      </div>
      <div class="tg-product-caption">
        ${showHeading?`<h1 tabindex="-1">${e(product.name)}</h1>`:''}
        <strong class="catalog-product-price">${currency(product.price)}</strong>
        <dl>
          <div><dt>Статус</dt><dd>${product.active?(product.visible?'В работе':'Скрыт'):'В архиве'}</dd></div>
          <div><dt>Категория</dt><dd>${e(categoryName(product.category))}</dd></div>
          ${product.sku?`<div><dt>Артикул</dt><dd>${e(product.sku)}</dd></div>`:''}
          <div><dt>Остаток</dt><dd>${units(product.stock)} шт.</dd></div>
          <div><dt>Кэшбек за единицу</dt><dd>${currency(orderCashback(data.loyalty||loyaltyDefaults,product.price,[{quantity:1,cashback_points:product.cashback_points}]))}</dd></div>
          <div><dt>По себестоимости</dt><dd>${currency(product.stock*product.cost)}</dd></div>
          <div><dt>По цене продажи</dt><dd>${currency(product.stock*product.price)}</dd></div>
          ${created&&Number.isFinite(created.getTime())?`<div><dt>Создан</dt><dd>${new Intl.DateTimeFormat('ru-RU').format(created)}</dd></div>`:''}
        </dl>
      </div>
    </header>
    <div class="tg-product-tabs" role="group" aria-label="Карточка товара">
      ${tabs.map(([key,label])=>`<button type="button" data-action="catalog-product-tab" data-value="${key}" aria-pressed="${view.tab===key}">${label}</button>`).join('')}
    </div>
    <div class="catalog-product-tab-content">${renderProductTab(data,product,view.tab,{icon})}</div>`;
}

export function renderCatalog(data,route,view,helpers,{sort,actions}) {
  const {icon}=helpers;
  const product=route.id&&data.products.find(item=>item.id===route.id);
  if(product)return `<section class="tg-product">
    <div class="tg-catalog-top"><a class="tg-catalog-back" href="${e(catalogHref({...route,id:0}))}">${icon('back')}Каталог</a></div>
    ${renderProductDetails(data,product,view,helpers)}
  </section>`;
  return `<section class="tg-catalog">
    ${route.category!==null||route.all?`<a class="tg-catalog-back" href="#products">${icon('back')}Категории</a>`:''}
    <h1 tabindex="-1">${route.category!==null?e(categoryName(route.category)):route.all?'Все товары':'Товары'}</h1>
    <div class="tg-catalog-toolbar">
      <div class="tg-catalog-search">${icon('search')}<input type="search" id="tg-catalog-search" value="${e(view.search)}" placeholder="Поиск" aria-label="Поиск товаров"></div>
      ${sort}
      <div class="tg-catalog-status" role="group" aria-label="Статус товаров">
        <button type="button" data-action="catalog-status" data-value="all" aria-pressed="${view.filter!=='archived'}">В работе</button>
        <button type="button" data-action="catalog-status" data-value="archived" aria-pressed="${view.filter==='archived'}">Архив</button>
      </div>
      ${actions}
    </div>
    <div id="tg-catalog-results">${renderCatalogResults(data,route,view,helpers)}</div>
  </section>`;
}
