import { currency, escapeHtml as e, units } from './admin-report-view.js';

const itemCount = new Intl.PluralRules('ru-RU');
const countLabel = count => units(count)+' '+({one:'товар',few:'товара',many:'товаров'}[itemCount.select(count)]??'товара');
const operationDate = new Intl.DateTimeFormat('ru-RU',{dateStyle:'medium',timeStyle:'short'});

export function catalogRoute(hash) {
  const [page,query]=hash.replace(/^#/,'').split('?',2);
  if(page!=='products')return {category:null,id:0,table:false};
  const params=new URLSearchParams(query);
  const id=Number(params.get('item'));
  return {category:params.get('category'),id:Number.isSafeInteger(id)&&id>0?id:0,table:params.get('view')==='table'};
}

export function catalogHref({category=null,id=0,table=false}={}) {
  const params=new URLSearchParams();
  if(category!==null)params.set('category',category);
  if(id)params.set('item',id);
  if(table)params.set('view','table');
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

export function renderCatalogResults(data,route,search,{icon,artwork}) {
  const active=data.products.filter(product=>product.active);
  const query=search.trim().toLocaleLowerCase('ru');
  if(route.category===null&&!query){
    const categories=new Map(data.categories.map(name=>[name,0]));
    for(const product of active)categories.set(product.category,(categories.get(product.category)??0)+1);
    // Keep an uncategorized group below the configured categories.
    const groups=[...categories].sort(([a],[b])=>Number(!a)-Number(!b));
    return groups.length?`<ul class="tg-catalog-groups" aria-label="Категории товаров">${groups.map(([category,count])=>`
      <li><a class="tg-catalog-row" href="${e(catalogHref({category}))}">
        <span class="tg-catalog-thumbnail">${icon('folder')}</span>
        <span class="tg-catalog-label"><strong>${e(categoryName(category))}</strong><small>${countLabel(count)}</small></span>
        ${icon('chevron','tg-catalog-chevron')}
      </a></li>`).join('')}</ul>`:'<p class="tg-catalog-empty">Товаров пока нет.</p>';
  }
  const products=active.filter(product=>(route.category===null||product.category===route.category)&&
    (!query||[product.name,product.sku,product.category].some(value=>(value??'').toLocaleLowerCase('ru').includes(query))));
  if(!products.length)return `<p class="tg-catalog-empty">${query?'По этому запросу ничего не найдено.':'В категории пока нет товаров.'}</p>`;
  return `<ul class="tg-catalog-products" aria-label="Товары">${products.map(product=>`
    <li><a class="tg-catalog-row" href="${e(catalogHref({category:route.category,id:product.id}))}">
      <span class="tg-catalog-thumbnail">${artwork(product.image)}</span>
      <span class="tg-catalog-label"><strong>${e(product.name)}</strong><small>${currency(product.price)}</small></span>
      <span class="tg-catalog-stock ${product.stock?'':'out'}">${units(product.stock)} шт.</span>
      ${icon('chevron','tg-catalog-chevron')}
    </a></li>`).join('')}</ul>`;
}

function renderOptions(product,{icon}) {
  const variants=product.flavor_options??[];
  const items=variants.length
    ? [...variants,...(product.unassigned_stock>0?[{name:'Без варианта',stock:product.unassigned_stock}]:[])]
    : [{name:'Общий остаток',stock:product.stock}];
  return `<ul class="tg-product-facts">${items.map(({name,stock})=>`
    <li>
      <span class="tg-option-status ${stock===null?'unknown':stock>0?'available':'out'}" aria-hidden="true">${icon(stock===null?'help':stock>0?'check':'close')}</span>
      <span>${e(name)}</span>
      <strong>${stock===null?'—':units(stock)+' шт.'}</strong>
    </li>`).join('')}</ul>
    ${variants.length&&!product.flavor_stock_tracked?`<p class="tg-catalog-note">Остаток ведётся по товару целиком: ${units(product.stock)} шт.</p>`:''}`;
}

function renderHistory(data,id) {
  const entries=productHistory(data,id);
  if(!entries.length)return '<p class="tg-catalog-empty">История по этому товару пока пуста.</p>';
  return `<ul class="tg-product-facts tg-product-history">${entries.map(entry=>`
    <li><span><b>${entry.label}</b><time datetime="${entry.date.toISOString()}">${operationDate.format(entry.date)}</time></span>
      <strong class="${entry.direction>0?'incoming':''}">${entry.direction>0?'+':'−'}${units(entry.quantity)} шт.</strong>
    </li>`).join('')}</ul>`;
}

export function renderCatalog(data,route,view,helpers) {
  const {icon,artwork}=helpers;
  const product=route.id&&data.products.find(item=>item.id===route.id);
  if(product){
    const photos=product.images?.length?product.images:[product.image];
    const index=Math.min(view.photo,photos.length-1);
    return `<section class="tg-product">
      <div class="tg-catalog-top">
        <a class="tg-catalog-back" href="${e(catalogHref({category:route.category}))}">${icon('back')}Каталог</a>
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
        <div class="tg-product-caption"><div><h1 tabindex="-1">${e(product.name)}</h1>${product.sku?`<small>${e(product.sku)}</small>`:''}</div><strong>${currency(product.price)}</strong></div>
      </header>
      <div class="tg-product-tabs" role="group" aria-label="Карточка товара">
        <button type="button" data-action="catalog-product-tab" data-value="options" aria-pressed="${view.tab==='options'}">Опции</button>
        <button type="button" data-action="catalog-product-tab" data-value="history" aria-pressed="${view.tab==='history'}">История</button>
      </div>
      ${view.tab==='history'?renderHistory(data,product.id):renderOptions(product,helpers)}
    </section>`;
  }
  return `<section class="tg-catalog">
    ${route.category!==null?`<a class="tg-catalog-back" href="#products">${icon('back')}Категории</a>`:''}
    <div class="tg-catalog-top tg-catalog-heading">
      <h1 tabindex="-1">${route.category===null?'Товары':e(categoryName(route.category))}</h1>
      <a class="tg-catalog-table" href="${e(catalogHref({table:true}))}">${icon('grid')}Таблица</a>
    </div>
    <div class="tg-catalog-search">${icon('search')}<input type="search" id="tg-catalog-search" value="${e(view.search)}" placeholder="Название или артикул" aria-label="Поиск товаров"></div>
    <div id="tg-catalog-results">${renderCatalogResults(data,route,view.search,helpers)}</div>
  </section>`;
}
