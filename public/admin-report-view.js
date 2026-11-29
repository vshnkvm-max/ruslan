export const escapeHtml = value => String(value??'').replace(/[&<>"']/g, character=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
const numbers = new Intl.NumberFormat('ru-RU',{maximumFractionDigits:0});
export const units = value => numbers.format(value);
export const currency = value => units(value)+' ₽';

export function stockVariants(product) {
  const options=product.flavor_options;
  if(!options?.length)return '';
  const shared=!product.flavor_stock_tracked;
  const unassigned=!shared && product.unassigned_stock>0;
  return `<details class="stock-variants">
    <summary>Варианты · ${options.length}</summary>
    <ul aria-label="Остатки по вариантам">
      ${options.map(option=>`<li><span>${escapeHtml(option.name)}</span><strong>${option.stock===null?'—':units(option.stock)+' шт.'}</strong></li>`).join('')}
      ${unassigned?`<li><span>Без варианта</span><strong>${units(product.unassigned_stock)} шт.</strong></li>`:''}
    </ul>
    ${shared?'<p>Остаток учитывается по товару целиком.</p>':''}
  </details>`;
}

export function statisticsChart(values, labels) {
  const width=680,height=196,left=55,top=12,plotWidth=610,plotHeight=148;
  const high=Math.ceil(Math.max(1,...values)/4)*4;
  const low=Math.floor(Math.min(0,...values)/4)*4;
  const x=index=>left+index*plotWidth/Math.max(1,values.length-1);
  const y=value=>top+plotHeight*(high-value)/(high-low);
  const line=values.map((value,index)=>`${index?'L':'M'}${x(index)},${y(value)}`).join(' ');
  const step=Math.max(1,Math.ceil(labels.length/8));
  return `<div class="statistics-chart"><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="График показателя за выбранный период">
    ${Array.from({length:5},(_,index)=>{
      const value=low+(high-low)/4*index;
      return `<line x1="${left}" x2="${left+plotWidth}" y1="${y(value)}" y2="${y(value)}" class="chart-grid"/><text x="${left-8}" y="${y(value)+4}" text-anchor="end">${units(value)}</text>`;
    }).join('')}
    <path d="${line} L${x(values.length-1)},${y(0)} L${left},${y(0)} Z" class="chart-area"/>
    <path d="${line}" class="chart-line"/>
    ${values.map((value,index)=>`<circle cx="${x(index)}" cy="${y(value)}" r="3" class="chart-point"><title>${escapeHtml(labels[index])} · ${currency(value)}</title></circle>${
      index%step===0?`<text x="${x(index)}" y="${top+plotHeight+24}" text-anchor="middle">${escapeHtml(labels[index])}</text>`:''
    }`).join('')}
  </svg></div>`;
}
