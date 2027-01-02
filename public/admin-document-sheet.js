import { documentDay, documentParties } from './document-dates.js';
import { adminIcon, animateAdmin, currency, escapeHtml as e, units } from './admin-report-view.js';
import { createQuantitySheet } from './admin-quantity-sheet.js';
import { draftFlavor, findFlavor, openVariantBulk } from './variant-bulk.js';

const documentTypes={
  sale:{label:'Продажа',party:'Покупатель',field:'customer'},
  purchase:{label:'Закупка',party:'Поставщик',field:'supplier'},
  writeoff:{label:'Списание',party:'Причина списания',field:'reason'}
};
const menu=[...Object.entries(documentTypes).map(([kind,{label}])=>[kind,label]),['product','Товар'],['supplier','Поставщик']];
const menuIcons={sale:'bag',purchase:'packageIn',writeoff:'remove',product:'box',supplier:'truck'};
const field=(name,label,attrs='',value='')=>`<label>${label}<input name="${name}" value="${e(value)}" ${attrs}></label>`;
const number = 'type="number" inputmode="numeric" min="0" max="100000000" required';
const quantityInput = 'type="number" inputmode="numeric" min="0" max="1000000" required';

export function createDocumentSheet({api, data, afterChange}) {
  const sheet=document.querySelector('#document-sheet'), title=sheet.querySelector('h2');
  const content=sheet.querySelector('#sheet-content'), error=sheet.querySelector('#sheet-error');
  const entry=createQuantitySheet();
  let draft, busy=false, closing=false, viewId=0;

  function showError(message='') { error.textContent=message;error.hidden=!message; }
  function open(titleText,html) {
    sheet.classList.remove('picker-sheet');
    title.textContent=titleText;
    content.innerHTML=html;
    showError();
    if(!sheet.open){
      sheet.showModal();
      animateAdmin(sheet,[{opacity:.2,transform:'translateY(32px)'},{opacity:1,transform:'translateY(0)'}],280);
    }else{
      animateAdmin(content,[{opacity:.35,transform:'translateY(7px)'},{opacity:1,transform:'translateY(0)'}],200);
    }
    sheet.scrollTop=0;
  }
  async function closeSheet() {
    if(!sheet.open||closing)return;
    closing=true;
    try {
      const exit=animateAdmin(sheet,[{opacity:1,transform:'translateY(0)'},{opacity:0,transform:'translateY(28px)'}],170);
      if(exit)await exit.finished.catch(()=>{});
      if(sheet.open)sheet.close();
    }finally{closing=false;}
  }
  function showMenu() {
    if(busy||closing)return;
    draft=null;
    open('Создать документ',`<div class="sheet-menu">${menu.map(([kind,label])=>`<button type="button" data-kind="${kind}">
      <span class="record-icon">${adminIcon(menuIcons[kind])}</span><strong>${label}</strong>${adminIcon('arrow')}
    </button>`).join('')}</div>`);
  }
  function showForm(kind) {
    const key=crypto.randomUUID();
    if(kind==='product'||kind==='supplier'){
      draft={kind,key};
      const {categories}=data();
      open(kind==='product'?'Новый товар':'Новый поставщик',`<form id="sheet-form" class="sheet-form">
        ${field('name','Название','maxlength="200" required')}
        ${kind==='product'?
          `${field('sku','Артикул','maxlength="40" placeholder="Будет создан автоматически"')}
          ${field('category','Категория','maxlength="80" list="sheet-categories"')}
          <datalist id="sheet-categories">${categories.map(name=>`<option value="${e(name)}"></option>`).join('')}</datalist>
          <div class="sheet-columns">${field('price','Розничная цена, ₽',number,0)}${field('cost','Себестоимость, ₽',number,0)}</div>
          <label>Описание<textarea name="description" rows="3" maxlength="2000"></textarea></label>`
          :field('contact','Контакты','maxlength="200" placeholder="Телефон или Telegram"')}
        <button class="admin-primary" type="submit">Сохранить</button>
      </form>`);
      return;
    }
    const type=documentTypes[kind];
    const suppliers=data().suppliers;
    draft={kind,key,lines:new Map(),documentScroll:0};
    open(type.label,`<form id="sheet-form" class="sheet-form">
      ${kind==='writeoff'?'':`<div class="document-tabs" role="group" aria-label="Раздел документа">
        <button type="button" data-document-tab="details" aria-pressed="true">Документ</button>
        <button type="button" data-document-tab="payment" aria-pressed="false">Оплата</button>
      </div>`}
      <div class="document-pane" data-document-pane="details">
      ${field(type.field,type.party,kind==='writeoff'?'maxlength="200" required':'maxlength="200"',documentParties[kind])}
      ${kind==='writeoff'?'':field('document_date','Дата документа','type="date" required',documentDay())}
      ${kind==='purchase'&&suppliers.length?`<label>Из списка поставщиков<select id="supplier-choice"><option value="">Выбрать поставщика</option>${suppliers.map(({name,contact})=>`<option value="${e(name)}">${e(name)}${contact?' · '+e(contact):''}</option>`).join('')}</select></label>`:''}
      <section class="document-selection" aria-label="Строки документа">
        <div class="document-selection-heading"><h3>Товары</h3><button type="button" class="admin-secondary" data-show-picker>Добавить товары</button></div>
        <div id="document-lines"></div>
      </section>
      <label>Комментарий<textarea name="comment" rows="2" maxlength="2000"></textarea></label>
      </div>
      ${kind==='writeoff'?'':`<div class="document-pane" data-document-pane="payment" hidden>
        <div class="sheet-columns">${field('paid','Оплачено, ₽',number,0)}
        <button class="admin-secondary" type="button" id="pay-total">Вся сумма</button></div>
        <dl class="payment-breakdown">
          <div><dt>Сумма документа</dt><dd id="payment-total">0 ₽</dd></div>
          <div><dt>Осталось оплатить</dt><dd id="payment-due">0 ₽</dd></div>
        </dl>
      </div>`}
      <div class="document-total"><span>Итого</span><strong id="document-total">0 ₽</strong></div>
      <button type="submit" class="admin-primary" value="posted">Провести ${{sale:'продажу',purchase:'закупку',writeoff:'списание'}[kind]}</button>
      <button type="submit" class="admin-secondary" value="draft">Сохранить черновик</button>
    </form>
    <section class="document-picker" aria-label="Выбор товаров" hidden>
      <div class="picker-filters">
        <label class="picker-search">${adminIcon('search')}<input id="pick-query" type="search" aria-label="Поиск товаров" placeholder="Товар или артикул"></label>
        <label class="picker-category"><span class="sr-only">Категория</span><select id="pick-category">
          <option value="">Все категории</option>
          ${data().categories.map(name=>`<option value="${e(name)}">${e(name)}</option>`).join('')}
        </select></label>
      </div>
      <div class="pick-items" id="pick-items"></div>
      <div class="picker-footer"><span id="picker-total" aria-live="polite"></span>
        <button type="button" class="admin-primary" data-show-document>Перейти в документ</button>
      </div>
    </section>`);
    renderLines();
    showPicker();
  }
  function showPicker() {
    draft.documentScroll=sheet.scrollTop;
    content.querySelector('#sheet-form').hidden=true;
    content.querySelector('.document-picker').hidden=false;
    title.textContent='Каталог';
    sheet.classList.add('picker-sheet');
    showError();
    renderPicker();
    sheet.scrollTop=0;
    animateAdmin(content.querySelector('.document-picker'),[{opacity:.4,transform:'translateX(7px)'},{opacity:1,transform:'translateX(0)'}],190);
    sheet.querySelector('.picker-back').focus({preventScroll:true});
  }
  function showDocumentForm() {
    content.querySelector('.document-picker').hidden=true;
    content.querySelector('#sheet-form').hidden=false;
    title.textContent=documentTypes[draft.kind].label;
    sheet.classList.remove('picker-sheet');
    sheet.scrollTop=draft.documentScroll;
    showError();
    animateAdmin(content.querySelector('#sheet-form'),[{opacity:.4,transform:'translateX(-7px)'},{opacity:1,transform:'translateX(0)'}],190);
    content.querySelector('[data-show-picker]').focus({preventScroll:true});
  }
  function selectDocumentTab(key) {
    for(const tab of content.querySelectorAll('[data-document-tab]'))tab.setAttribute('aria-pressed',String(tab.dataset.documentTab===key));
    for(const panel of content.querySelectorAll('[data-document-pane]'))panel.hidden=panel.dataset.documentPane!==key;
  }
  function renderPicker() {
    const query=content.querySelector('#pick-query').value.trim().toLocaleLowerCase('ru');
    const category=content.querySelector('#pick-category').value;
    const products=data().products.filter(product=>product.active&&(draft.kind==='purchase'||product.stock>0)&&
      (!category||product.category===category)&&
      [product.name,product.sku].some(value=>value?.toLocaleLowerCase('ru').includes(query)));
    const list=products.map(product=>{
      const line=draft.lines.get(product.id);
      return `<button type="button" data-pick="${product.id}" class="picker-row ${line?'selected':''}">
        <span class="record-icon">${adminIcon('box')}</span>
        <span class="picker-product"><strong>${e(product.name)}</strong><small>${currency(line?.unit??(draft.kind==='sale'?product.price:product.cost))} · ${units(product.stock)} шт. на складе</small></span>
        <span class="pick-icon ${line?'picked':''}" aria-label="${line?'Выбрано '+units(count(line))+' шт.':'Добавить'}">${line?units(count(line)):'+'}</span>
      </button>`;
    });
    content.querySelector('#pick-items').innerHTML=list.join('')||'<p class="report-note">Товары не найдены.</p>';
    content.querySelector('#picker-total').textContent=draft.lines.size?'Выбрано: '+units(draft.lines.size)+' · '+currency(total()):'';
  }
  const count = line=>line.variants?.reduce((sum,option)=>sum+option.quantity,0)??line.quantity;
  const total = ()=>[...draft.lines.values()].reduce((sum,line)=>sum+count(line)*line.unit,0);
  function updateTotals() {
    const amount=total();
    content.querySelector('#document-total').textContent=currency(amount);
    const paid=content.querySelector('[name=paid]');
    if(paid){
      content.querySelector('#payment-total').textContent=currency(amount);
      content.querySelector('#payment-due').textContent=currency(Math.max(0,amount-(Number(paid.value)||0)));
    }
    for(const [id,line] of draft.lines){
      content.querySelector(`[data-row-total="${id}"]`).textContent=currency(line.unit*count(line));
      const countLabel=content.querySelector(`[data-count="${id}"]`);
      if(countLabel)countLabel.textContent=units(count(line))+' шт.';
    }
  }
  function stepper(value,label,scope='',index='') {
    return `<div class="quantity-stepper">
      <button type="button" data-step="-1" aria-label="Уменьшить ${e(label)}">−</button>
      <input aria-label="${e(label)}" ${quantityInput} value="${value}" data-field="quantity" ${scope} ${index}>
      <button type="button" data-step="1" aria-label="Увеличить ${e(label)}">+</button>
    </div>`;
  }
  function renderLines() {
    const previouslyOpen=new Set([...content.querySelectorAll('details[open]')].map(details=>details.closest('[data-line]').dataset.line));
    const purchase=draft.kind==='purchase';
    content.querySelector('#document-lines').innerHTML=[...draft.lines].map(([id,line])=>{
      const showVariants=line.variants||purchase;
      return `<article class="document-line" data-line="${id}">
        <div class="document-line-heading"><button type="button" class="document-edit-line" data-edit-line aria-label="Изменить ${e(line.product.name)}">${e(line.product.name)}${adminIcon('arrow')}</button><button type="button" data-remove aria-label="Убрать ${e(line.product.name)}">×</button></div>
        <div class="document-line-controls">
          ${line.variants?`<span class="line-count" data-count="${id}">${units(count(line))} шт.</span>`:stepper(line.quantity,'Количество '+line.product.name)}
          ${draft.kind==='writeoff'?`<span class="line-count">${currency(line.unit)} за шт.</span>`:`<label class="unit-input">${purchase?'Закупка':'Цена'} за шт., ₽<input aria-label="Цена за штуку" ${number} data-field="unit" value="${line.unit}"></label>`}
        </div>
        ${showVariants?`<details ${previouslyOpen.has(String(id))||line.variants&&line.variants.every(option=>!option.quantity)?'open':''}>
          <summary>Вкусы ${line.variants?`· ${line.variants.length}`:''}</summary>
          ${line.variants?.map((option,index)=>`<div class="variant-line" data-flavor-row>
            <div>${e(option.name??'Без вкуса')}${option.stock!==null?`<small>На складе ${units(option.stock)} шт.</small>`:''}</div>
            ${stepper(option.quantity,'Количество '+(option.name??'без вкуса'), 'data-variant',`data-index="${index}"`)}
            ${purchase?`<label class="variant-markup">Наценка, ₽<input type="number" inputmode="text" min="-100000000" max="100000000" value="${option.markup}" data-field="markup" data-variant data-index="${index}"></label>`:''}
            ${purchase?`<div class="compact-flavor-actions">
              <button type="button" class="admin-secondary" data-edit-flavor aria-label="Изменить количество: ${e(option.name)}">${adminIcon('edit')}</button>
              <button type="button" class="admin-secondary" data-remove-flavor="${index}" aria-label="Убрать из закупки: ${e(option.name)}"
                ${line.product.flavor_options.some(flavor=>flavor.name===option.name&&flavor.stock!==0)?'disabled':''}>${adminIcon('remove')}</button>
            </div>`:''}
          </div>`).join('')??''}
          ${purchase?`<div class="variant-add"><input aria-label="Название нового вкуса" maxlength="80" placeholder="Новый вкус"><button type="button" data-add-variant aria-label="Добавить вкус">+</button></div>
            <button type="button" class="admin-secondary" data-line-bulk>Вставить список вкусов</button>`:''}
        </details>`:''}
        <div class="line-total" data-row-total="${id}"></div>
      </article>`;
    }).join('')||'<p class="report-note">В документе пока нет товаров.</p>';
    updateTotals();
  }
  function editProduct(id,active='quantity') {
    const existing=draft.lines.get(id);
    if(!existing&&draft.lines.size>=100){showError('В документ можно добавить до 100 товаров.');return;}
    const product=data().products.find(item=>item.id===id);
    if(!product)return;
    const purchase=draft.kind==='purchase';
    const hasVariants=product.flavor_options.length>0||product.flavor_stock_tracked;
    const variantNames=product.flavor_options.map(option=>({...option,quantity:0}));
    const variants=purchase?variantNames:variantNames.filter(option=>option.stock>0);
    if(!purchase&&product.unassigned_stock>0)variants.unshift({name:null,stock:product.unassigned_stock,quantity:0});
    const line=existing??{product,quantity:1,unit:draft.kind==='sale'?product.price:product.cost,
      variants:hasVariants&&(purchase||product.flavor_stock_tracked)&&variants.length?variants:null};
    const source=draft;
    entry.open(line,{kind:source.kind,active,limit:(line,index)=>{
      if(purchase)return 1000000;
      return line.variants?line.variants[index].stock??product.stock:product.stock;
    },save:updated=>{
      if(draft!==source)return;
      if(count(updated)>0)draft.lines.set(id,updated);
      else draft.lines.delete(id);
      const inPicker=sheet.classList.contains('picker-sheet');
      if(inPicker)renderPicker();
      renderLines();
      return content.querySelector(inPicker?`[data-pick="${id}"]`:`[data-line="${id}"] [data-edit-line]`);
    }});
  }
  function updateLine(input) {
    const line=draft?.lines?.get(Number(input.closest('[data-line]')?.dataset.line));
    if(!line)return;
    const target=input.hasAttribute('data-variant')?line.variants[Number(input.dataset.index)]:line;
    target[input.dataset.field]=Number(input.value)||0;
    updateTotals();
  }
  async function submit(action,payload) {
    if(busy)return;
    busy=true;showError();
    const disabled=[...content.querySelectorAll('button,input,select,textarea')].filter(control=>!control.disabled);
    disabled.forEach(control=>{control.disabled=true;});
    try {
      await api('action',{action,payload});
      await afterChange();
      await closeSheet();
    } catch(err) {
      showError(err.message);
    } finally {
      busy=false;disabled.forEach(control=>{control.disabled=false;});
    }
  }
  function getPayload(form,posted) {
    const raw=Object.fromEntries(new FormData(form)), kind=draft.kind;
    if(kind==='product')return {name:raw.name,sku:raw.sku.trim()||undefined,category:raw.category,price:Number(raw.price),
      cost:Number(raw.cost),description:raw.description,request_key:draft.key};
    if(kind==='supplier')return {...raw,request_key:draft.key};
    const purchase=kind==='purchase',type=documentTypes[kind];
    const items=[...draft.lines.values()].map(line=>({
      product_id:line.product.id,[purchase?'cost':'price']:line.unit,quantity:line.quantity,
      ...(line.variants?{flavors:line.variants.map(({name,quantity,markup})=>({name,quantity,...(purchase?{markup}:{})}))}:{})
    }));
    return {kind,[type.field]:raw[type.field],comment:raw.comment,document_date:raw.document_date,paid:Number(raw.paid||0),items,posted,request_key:draft.key};
  }
  async function showDocument(kind,id) {
    if(busy||closing)return;
    const current=++viewId;
    draft={kind};
    open(documentTypes[kind].label+' #'+id,'<p class="report-note">Загрузка документа…</p>');
    try {
      const doc=await api('document',{kind,id});
      if(current!==viewId||!sheet.open)return;
      content.innerHTML=`<p class="report-note">${e(doc.party)} · ${doc.posted?'Проведён':'Черновик'}</p>
        ${kind==='writeoff'?'':`<form class="sheet-form" id="document-date-form" data-id="${id}" data-kind="${kind}">
          ${field('document_date','Дата документа','type="date" required',doc.document_date??documentDay(doc.date))}
          <button type="submit" class="admin-secondary">Сохранить дату</button>
        </form>`}
        ${doc.comment?`<p class="report-note">${e(doc.comment)}</p>`:''}
        <ul class="document-preview">${doc.items.map(item=>`<li><div><strong>${e(item.name)}</strong>
          <small>${units(item.quantity)} шт. × ${currency(item.price??item.cost)}</small>
          ${item.flavors?.filter(option=>option.quantity).map(option=>`<small>${e(option.name??'Без вкуса')} · ${units(option.quantity)} шт.</small>`).join('')??''}
        </div><strong>${currency(item.quantity*(item.price??item.cost))}</strong></li>`).join('')}</ul>
        <div class="document-total"><span>Итого</span><strong>${currency(doc.total)}</strong></div>
        ${kind==='writeoff'?'':`<p class="report-note">Оплачено ${currency(doc.paid)}</p>`}
        ${doc.posted?'':`<button class="admin-primary" data-post-draft="${id}" data-kind-name="${kind}">Провести документ</button>`}`;
    } catch(err) {if(current===viewId)showError(err.message);}
  }
  content.addEventListener('submit',async event=>{
    const form=event.target;
    if(form.id!=='document-date-form')return;
    event.preventDefault();
    await submit('document-date',{kind:form.dataset.kind,id:Number(form.dataset.id),document_date:form.elements.document_date.value});
  });
  sheet.addEventListener('close',()=>{
    if(sheet.open)return;
    entry.close();
    viewId++;draft=null;content.replaceChildren();
  });
  sheet.addEventListener('cancel',event=>{
    event.preventDefault();
    if(!busy&&!['purchase','sale'].includes(draft?.kind))void closeSheet();
  });
  sheet.addEventListener('click',event=>{
    if(busy||closing)return;
    if(event.target.closest('#close-document')||event.target===sheet&&!['purchase','sale'].includes(draft?.kind)){void closeSheet();return;}
    const button=event.target.closest('button');
    if(!button)return;
    const {kind,pick,step,postDraft,kindName,documentTab}=button.dataset;
    if(kind)showForm(kind);
    if(pick)editProduct(Number(pick));
    if(button.hasAttribute('data-show-picker'))showPicker();
    if(button.hasAttribute('data-show-document'))showDocumentForm();
    if(documentTab)selectDocumentTab(documentTab);
    if(postDraft)void submit('post-draft',{kind:kindName,id:Number(postDraft)});
    if(button.id==='pay-total'){
      content.querySelector('[name=paid]').value=total();
      updateTotals();
    }
    const id=Number(button.closest('[data-line]')?.dataset.line);
    if(button.hasAttribute('data-line-bulk')){
      const line=draft.lines.get(id);
      openVariantBulk({knownOptions:line.product.flavor_options,current:line.variants??[],save(rows){
        line.variants=rows;
        renderLines();
        return content.querySelector(`[data-line="${id}"] [data-line-bulk]`);
      }});
    }
    if(button.hasAttribute('data-edit-line'))editProduct(id);
    if(button.hasAttribute('data-edit-flavor')){
      const input=button.closest('[data-flavor-row]').querySelector('[data-field="quantity"]');
      input?.focus();input?.select();
    }
    if(button.hasAttribute('data-remove-flavor')&&!button.disabled){
      const line=draft.lines.get(id);
      line.variants=line.variants.filter((_,index)=>index!==Number(button.dataset.removeFlavor));
      if(!line.variants.length){line.variants=null;line.quantity=0;}
      renderLines();
      content.querySelector(`[data-line="${id}"] .variant-add input`)?.focus({preventScroll:true});
    }
    if(button.hasAttribute('data-remove')){
      draft.lines.delete(id);renderLines();
    }
    if(step){
      const input=button.parentElement.querySelector('input');
      input.value=Math.max(0,Math.min(1000000,(Number(input.value)||0)+Number(step)));
      updateLine(input);
    }
    if(button.hasAttribute('data-add-variant')){
      const input=button.parentElement.querySelector('input'),name=input.value.trim().normalize('NFC');
      if(!name){input.focus();return;}
      const line=draft.lines.get(id);
      const options=line.variants??[];
      if(options.length>=50||findFlavor(options,name)){showError('Проверьте название вкуса. Можно добавить до 50 разных вкусов.');return;}
      const option=findFlavor(line.product.flavor_options,name);
      line.variants=[...options,{...draftFlavor(name,option),quantity:1}];
      renderLines();
    }
  });
  sheet.addEventListener('input',event=>{
    if(event.target.id==='pick-query')renderPicker();
    if(event.target.name==='paid'&&draft?.lines)updateTotals();
    if(event.target.dataset.field)updateLine(event.target);
  });
  sheet.addEventListener('change',event=>{
    if(event.target.id==='pick-category')renderPicker();
    if(event.target.id==='supplier-choice'&&event.target.value)content.querySelector('[name=supplier]').value=event.target.value;
  });
  sheet.addEventListener('invalid',event=>{
    const panel=event.target.closest('[data-document-pane]');
    if(panel?.hidden)selectDocumentTab(panel.dataset.documentPane);
  },true);
  sheet.addEventListener('keydown',event=>{
    if(event.key==='Enter'&&event.target.matches('#pick-query,.variant-add input')){
      event.preventDefault();
      event.target.closest('.variant-add')?.querySelector('button').click();
    }
  });
  sheet.addEventListener('submit',event=>{
    if(event.target.id!=='sheet-form')return;
    event.preventDefault();
    const kind=draft.kind;
    if(draft.lines&&!draft.lines.size){showError('Добавьте товары в документ.');return;}
    const payload=getPayload(event.target,event.submitter?.value==='posted');
    void submit(Object.hasOwn(documentTypes,kind)?'document':kind,payload);
  });
  return {showMenu,showDocument};
}
