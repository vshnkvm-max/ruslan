import { animateAdmin, escapeHtml as e, units } from './admin-report-view.js';
import { openVariantBulk } from './variant-bulk.js';

const keys=[
  ['1','1'],['2','2'],['3','3'],['+','+'],
  ['4','4'],['5','5'],['6','6'],['-','−'],
  ['7','7'],['8','8'],['9','9'],['=','='],
  ['0','0']
];
const numbers = value=>({value,replace:true,left:null,operator:null});
const maximumUnit=100000000;
const maximumQuantity=1000000;

export function createQuantitySheet() {
  const sheet=document.querySelector('#quantity-sheet');
  const content=sheet.querySelector('#entry-content');
  let edit;

  function open(line,{kind,active,save,limit}) {
    const variants=line.variants?.map(option=>({...option}));
    const index=variants?.findIndex(option=>option.quantity>0)??-1;
    edit={
      line:{...line,variants},save,limit,active,kind,
      index:Math.max(index,0),price:numbers(line.unit),quantity:numbers(line.quantity)
    };
    if(variants)edit.quantity=numbers(variants[edit.index].quantity);
    sheet.querySelector('h2').textContent=line.product.name;
    const price={purchase:'Цена закупки',sale:'Цена продажи'}[kind];
    content.innerHTML=`
      ${variants?`<label class="entry-variant">Вариант<select id="entry-variant">${variants.map((option,i)=>
        `<option value="${i}" ${i===edit.index?'selected':''}>${e(option.name??'Без варианта')}</option>`).join('')}</select></label>`:''}
      ${kind==='purchase'?'<button type="button" class="admin-secondary" data-entry-bulk>Вставить список вариантов</button>':''}
      <div class="entry-fields" role="group" aria-label="Поля позиции">
        ${price?field('price',price):''}
        ${field('quantity','Количество')}
        <button type="button" class="entry-delete" data-key="Backspace" aria-label="Удалить цифру">⌫</button>
      </div>
      <p class="sheet-error entry-error" role="alert" hidden></p>
      <div class="entry-keys" role="group" aria-label="Цифровая клавиатура">
        ${keys.map(([key,label])=>`<button type="button" data-key="${key}"${/[+=-]/.test(key)?' class="entry-operator"':''}>${label}</button>`).join('')}
        <button type="button" data-key="Enter" class="admin-primary entry-commit">Готово <span aria-hidden="true">↵</span></button>
      </div>`;
    refresh();
    sheet.showModal();
    content.querySelector('[data-entry-field="'+edit.active+'"]').focus({preventScroll:true});
    animateAdmin(sheet,[{opacity:.25,transform:'translateY(25px)'},{opacity:1,transform:'translateY(0)'}],240);
  }

  function field(key,label) {
    return `<button type="button" class="entry-field" data-entry-field="${key}" aria-pressed="false">
      <span>${label}</span><strong aria-live="polite"></strong>
    </button>`;
  }

  function refresh() {
    for(const button of content.querySelectorAll('[data-entry-field]')){
      const key=button.dataset.entryField,{value,left,operator}=edit[key];
      button.setAttribute('aria-pressed',String(key===edit.active));
      button.querySelector('strong').textContent=left!==null
        ? `${units(left)} ${operator==='-'?'−':'+'}${value===null?'':' '+units(value)}`
        : units(value??0)+(key==='price'?' ₽':'');
    }
    const error=content.querySelector('.entry-error');
    error.hidden=true;
  }

  function calculate(field) {
    if(field.left===null)return field.value??0;
    if(field.value===null)return field.left;
    return field.left+(field.operator==='-'?-field.value:field.value);
  }

  function enterKey(key) {
    const field=edit[edit.active];
    if(key==='Enter'){commit();return;}
    if(key==='Backspace'){
      field.value=field.replace?0:Number(String(field.value??0).slice(0,-1));
      field.replace=false;
    }else if(key==='+'||key==='-'){
      field.left=calculate(field);
      field.value=null;
      field.operator=key;
      field.replace=true;
    }else if(key==='='){
      Object.assign(field,numbers(calculate(field)));
    }else{
      const digits=field.replace?'':String(Math.abs(field.value??0));
      if(digits.length>=9)return;
      field.value=Number(digits+key);
      field.replace=false;
    }
    refresh();
  }

  function showError(text) {
    const error=content.querySelector('.entry-error');
    error.textContent=text;
    error.hidden=false;
  }

  function readQuantity() {
    const quantity=calculate(edit.quantity);
    const max=Math.min(maximumQuantity,edit.limit(edit.line,edit.index));
    if(!Number.isSafeInteger(quantity)||quantity<0||quantity>max){
      showError('Укажи количество от 0 до '+units(max)+'.');
      selectField('quantity',false);
      return false;
    }
    if(edit.line.variants)edit.line.variants[edit.index].quantity=quantity;
    else edit.line.quantity=quantity;
    return true;
  }

  function readPrice() {
    const price=calculate(edit.price);
    if(!Number.isSafeInteger(price)||price<0||price>maximumUnit){
      showError('Укажи цену от 0 до '+units(maximumUnit)+' ₽.');
      selectField('price',false);
      return false;
    }
    edit.line.unit=price;
    return true;
  }
  function commit() {
    if(!readPrice())return;
    if(!readQuantity())return;
    if(edit.line.variants?.reduce((sum,option)=>sum+option.quantity,0)>maximumQuantity){
      showError('Общее количество не может быть больше '+units(maximumQuantity)+'.');
      return;
    }
    const focusTarget=edit.save(edit.line);
    sheet.close();
    focusTarget?.focus({preventScroll:true});
  }

  function selectField(key,clear=true) {
    edit.active=key;
    edit[key].replace=true;
    const error=content.querySelector('.entry-error');
    const wasHidden=error.hidden;
    refresh();
    if(!clear){
      error.hidden=wasHidden;
      content.querySelector('[data-entry-field="'+key+'"]').focus({preventScroll:true});
    }
  }

  sheet.addEventListener('click',event=>{
    if(event.target.closest('#entry-close')||event.target===sheet&&!['purchase','sale'].includes(edit?.kind)){sheet.close();return;}
    if(event.target.closest('[data-entry-bulk]')){
      if(!readPrice()||!readQuantity())return;
      const current=edit;
      openVariantBulk({
        knownNames:current.line.product.flavor_options.map(option=>option.name),
        current:current.line.variants??[],
        save(rows){
          if(edit!==current)return;
          const target=current.save({...current.line,variants:rows});
          sheet.close();
          return target;
        }
      });
      return;
    }
    const field=event.target.closest('[data-entry-field]');
    if(field)selectField(field.dataset.entryField);
    const key=event.target.closest('[data-key]');
    if(key)enterKey(key.dataset.key);
  });
  sheet.addEventListener('cancel',event=>{
    if(['purchase','sale'].includes(edit?.kind))event.preventDefault();
  });
  sheet.addEventListener('change',event=>{
    if(event.target.id!=='entry-variant')return;
    if(!readQuantity()){event.target.value=edit.index;return;}
    edit.index=Number(event.target.value);
    edit.quantity=numbers(edit.line.variants[edit.index].quantity);
    selectField('quantity');
  });
  sheet.addEventListener('keydown',event=>{
    if(event.target.matches('select')||event.altKey||event.ctrlKey||event.metaKey)return;
    const {key}=event;
    if(key==='Enter'&&event.target.matches('#entry-close,[data-key]'))return;
    if(!/^([0-9+=-]|Backspace|Enter)$/.test(key))return;
    event.preventDefault();
    enterKey(key);
  });
  sheet.addEventListener('close',()=>{if(!sheet.open){content.replaceChildren();edit=null;}});
  return {open,close:()=>{if(sheet.open)sheet.close();}};
}
