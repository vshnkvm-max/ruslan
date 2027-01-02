export const escapeHtml = value => String(value??'').replace(/[&<>"']/g, character=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
const numbers = new Intl.NumberFormat('ru-RU',{maximumFractionDigits:0});
const compactNumbers = new Intl.NumberFormat('ru-RU',{notation:'compact',maximumFractionDigits:1});
export const units = value => numbers.format(value);
export const currency = value => units(value)+' ₽';

const icons={
  box:'m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Zm0 9 8-4.5M12 12 4 7.5M12 12v9',
  bag:'M5 8h14l1 12H4L5 8Zm4 2V6a3 3 0 0 1 6 0v4',
  cash:'M3 6h18v12H3V6Zm9 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
  packageIn:'M4 12v8h16v-8M12 3v11m-4-4 4 4 4-4',
  remove:'M5 6h14M9 6V4h6v2M7 6l1 14h8l1-14m-7 5h4',
  edit:'m16 3 5 5-12 12-6 1 1-6z M14 5l5 5',
  truck:'M3 6h12v11H3V6Zm12 4h4l2 3v4h-6M7 17v2m11-2v2',
  map:'M12 21s6-5 6-11a6 6 0 0 0-12 0c0 6 6 11 6 11Zm0-13a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z',
  person:'M4 20c0-4 3-6 8-6s8 2 8 6M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z',
  arrow:'M9 6l6 6-6 6',
  search:'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm5 12 4 4'
};
export const adminIcon=name=>`<svg class="admin-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="${icons[name]}"/></svg>`;

export function animateAdmin(element,keyframes,duration=240) {
  if(window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  return element?.animate?.(keyframes,{duration,easing:'cubic-bezier(.22,.72,.25,1)',fill:'none'});
}

export function stockVariants(product) {
  const options=product.flavor_options?.filter(option=>option.stock!==0||!option.hide_empty);
  if(!options?.length)return '';
  const shared=!product.flavor_stock_tracked;
  const unassigned=!shared && product.unassigned_stock>0;
  return `<details class="stock-variants">
    <summary>Вкусы · ${options.length}</summary>
    <ul aria-label="Остатки по вкусам">
      ${options.map(option=>`<li><span>${escapeHtml(option.name)}</span><strong>${option.stock===null?'—':units(option.stock)+' шт.'}</strong></li>`).join('')}
      ${unassigned?`<li><span>Без вкуса</span><strong>${units(product.unassigned_stock)} шт.</strong></li>`:''}
    </ul>
    ${shared?'<p>Остаток учитывается по товару целиком.</p>':''}
  </details>`;
}

export function statisticsChart(values, labels, compact=false) {
  const flat=values.every(value=>value===0);
  const height=flat?92:compact?150:180;
  const left=64, right=23, top=14;
  const labelStep=labels.some(label=>label.includes(':'))?46:32;
  const width=Math.max(compact?340:650,left+right+labelStep*(labels.length-1));
  const plotWidth=width-left-right,plotHeight=height-top-28;
  const high=flat?1:Math.ceil(Math.max(1,...values)/4)*4;
  const low=Math.floor(Math.min(0,...values)/4)*4;
  const x=index=>left+index*plotWidth/Math.max(1,values.length-1);
  const y=value=>top+plotHeight*(high-value)/(high-low);
  const line=values.map((value,index)=>`${index?'L':'M'}${x(index)},${y(value)}`).join(' ');
  const gridValues=flat?[0]:Array.from({length:5},(_,index)=>low+(high-low)/4*index);
  return `<div class="statistics-chart" tabindex="0" role="region" aria-label="График показателя за выбранный период">
    <svg viewBox="0 0 ${width} ${height}" style="min-width:${width}px" aria-hidden="true">
     ${gridValues.map(value=>{
       const label=Math.abs(value)>=1000?compactNumbers.format(value):units(value);
       return `<line x1="${left}" x2="${left+plotWidth}" y1="${y(value)}" y2="${y(value)}" class="chart-grid"/><text x="${left-7}" y="${y(value)+4}" text-anchor="end">${label}</text>`;
     }).join('')}
     <path d="${line} L${x(values.length-1)},${y(0)} L${left},${y(0)} Z" class="chart-area"/>
     <path d="${line}" class="chart-line" pathLength="1"/>
     ${values.map((value,index)=>`
      <circle cx="${x(index)}" cy="${y(value)}" r="3" class="chart-point"><title>${escapeHtml(labels[index])} · ${currency(value)}</title></circle>
      <text class="chart-period-label" x="${x(index)}" y="${height-7}" text-anchor="middle">${escapeHtml(labels[index])}</text>`).join('')}
    </svg>
  </div>
  <details class="statistics-values">
   <summary>Значения по датам и времени</summary>
   <table><thead><tr><th scope="col">Дата или время</th><th scope="col">Сумма</th></tr></thead>
    <tbody>${values.map((value,index)=>`<tr><th scope="row">${escapeHtml(labels[index])}</th><td>${currency(value)}</td></tr>`).join('')}</tbody>
   </table>
  </details>`;
}
