import { escapeHtml } from './admin-report-view.js';

const keyFor = name => name.normalize('NFC').toLocaleLowerCase('ru');

export function parseVariantList(text, knownNames) {
  const known = new Set(knownNames.map(keyFor));
  const seen = new Set();
  const entries = [], errors = [];
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line=raw.trim();
    if (!line) continue;
    const match=/^(.+?)\s+([0-9]+)$/.exec(line);
    const name=match?.[1].normalize('NFC');
    const quantity=Number(match?.[2]);
    if (!name || name.length>80 || !name.isWellFormed() || /\p{Cc}/u.test(name) ||
      !Number.isSafeInteger(quantity) || quantity<1 || quantity>1000000) {
      errors.push((index+1)+': укажите название и целое количество от 1 до 1 000 000.');
      continue;
    }
    const key=keyFor(name);
    if (seen.has(key)) {
      errors.push((index+1)+': название повторяется.');
      continue;
    }
    seen.add(key);
    entries.push({name,quantity,existing:known.has(key)});
  }
  return {entries,errors};
}

export function mergeVariantList(current, entries) {
  const merged=new Map(current.map(row=>[row.name===null?null:keyFor(row.name),{...row}]));
  for (const entry of entries) {
    const key=keyFor(entry.name);
    const row=merged.get(key)??{name:entry.name,stock:0,markup:0,originalMarkup:0};
    merged.set(key,{...row,quantity:entry.quantity});
  }
  const rows=[...merged.values()];
  if(rows.length>50)throw new Error('В одном товаре может быть до 50 вариантов.');
  if(rows.reduce((sum,row)=>sum+row.quantity,0)>1000000)throw new Error('Всего можно указать до 1 000 000 единиц.');
  return rows;
}

export function openVariantBulk({knownNames,current,save}) {
  const trigger=document.activeElement;
  const dialog=document.createElement('dialog');
  dialog.className='variant-bulk-dialog';
  dialog.setAttribute('aria-label','Массовый ввод вариантов');
  dialog.innerHTML='<form><header><h2>Массовый ввод вариантов</h2><button type="button" class="variant-bulk-close" aria-label="Закрыть список">×</button></header>'+
    '<label>Название и количество в каждой строке<textarea name="list" rows="5" maxlength="16000" spellcheck="false" placeholder="Ягодный морс 5&#10;Чёрный 2"></textarea></label>'+
    '<p class="variant-bulk-hint">Указанные количества заменят значения этих вариантов в документе.</p>'+
    '<div class="variant-bulk-preview"><button type="button" data-sort disabled>Сортировка: как в списке</button><ul aria-label="Предпросмотр"></ul></div>'+
    '<p data-error role="alert" hidden></p>'+
    '<footer><button type="button" data-cancel>Отмена</button><button type="submit" disabled>Сохранить</button></footer></form>';
  const form=dialog.querySelector('form'), input=form.elements.list;
  const list=form.querySelector('ul'), sort=form.querySelector('[data-sort]'), error=form.querySelector('[data-error]');
  const submit=form.querySelector('[type=submit]');
  const sortLabels=['как в списке','сначала новые','сначала добавленные'];
  let sorting=0, rows=null, focusTarget=trigger;
  function refresh() {
    const {entries,errors}=parseVariantList(input.value,knownNames);
    const preview=sorting?entries.slice().sort((a,b)=>(Number(a.existing)-Number(b.existing))*(sorting===1?1:-1)):entries;
    list.innerHTML=preview.map(({name,quantity,existing})=>
      '<li><span>'+escapeHtml(name)+'</span><strong>'+quantity+'</strong><span class="variant-bulk-mark '+(existing?'known':'new')+
      '" aria-label="'+(existing?'Уже есть':'Новый вариант')+'">'+(existing?'✓':'+')+'</span></li>').join('');
    sort.textContent='Сортировка: '+sortLabels[sorting];
    sort.disabled=entries.length<2;
    rows=null;
    if(entries.length&&!errors.length){
      try{rows=mergeVariantList(current,entries);}catch(err){errors.push(err.message);}
    }
    error.textContent=errors.slice(0,5).join('\n')+(errors.length>5?'\nДругих ошибок: '+(errors.length-5):'');
    error.hidden=!errors.length;
    submit.disabled=!rows;
  }
  input.addEventListener('input',refresh);
  sort.addEventListener('click',()=>{sorting=sorting===1?2:1;refresh();});
  form.addEventListener('submit',event=>{
    event.preventDefault();
    event.stopPropagation();
    if(!rows)return;
    const target=save(rows);
    if(target===false)return;
    if(target instanceof HTMLElement)focusTarget=target;
    dialog.close();
  });
  form.querySelector('[data-cancel]').addEventListener('click',()=>dialog.close());
  form.querySelector('.variant-bulk-close').addEventListener('click',()=>dialog.close());
  dialog.addEventListener('keydown',event=>event.stopPropagation());
  dialog.addEventListener('close',()=>{
    dialog.remove();
    if(focusTarget?.isConnected)focusTarget.focus({preventScroll:true});
  },{once:true});
  document.body.append(dialog);
  dialog.showModal();
  input.focus();
}
