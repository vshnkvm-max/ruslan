import { documentTimestamp, orderRevenueTimestamp } from './document-dates.js';
export const periods = {day:'День',week:'Неделя',month:'Месяц',year:'Год'};
export const measures = {revenue:'Выручка',cost:'Себестоимость',profit:'Прибыль',average:'Средний чек'};
const zone = 'Europe/Moscow';
const dayFormat = new Intl.DateTimeFormat('sv-SE',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:zone});
const hourFormat = new Intl.DateTimeFormat('en-GB',{hour:'2-digit',hourCycle:'h23',timeZone:zone});
const monthFormat = new Intl.DateTimeFormat('ru-RU',{month:'short',timeZone:'UTC'});
const calendarDay = date => date.toISOString().slice(0,10);
const dayLength = 86400000;
export const reportToday = () => dayFormat.format(new Date());

function timeBuckets(period, anchor) {
  const from = new Date(anchor+'T00:00:00Z');
  if (!Object.hasOwn(periods,period) || !Number.isFinite(from.getTime()) || calendarDay(from)!==anchor) {
    throw new RangeError('Выберите период отчёта.');
  }
  if(period==='week')from.setUTCDate(from.getUTCDate()-(from.getUTCDay()+6)%7);
  if(period==='month'||period==='year')from.setUTCDate(1);
  if(period==='year')from.setUTCMonth(0);
  const start=from.getTime();
  const end=new Date(from);
  if(period==='year')end.setUTCFullYear(end.getUTCFullYear()+1);
  else if(period==='month')end.setUTCMonth(end.getUTCMonth()+1);
  else end.setUTCDate(end.getUTCDate()+(period==='week'?7:1));
  const length=period==='day'?24:period==='year'?12:(end-from)/dayLength;
  const labels=Array.from({length},(_,index)=>{
    if(period==='day')return String(index).padStart(2,'0')+':00';
    const date=new Date(from);
    if(period==='year'){date.setUTCMonth(index);return monthFormat.format(date);}
    date.setUTCDate(date.getUTCDate()+index);
    return period==='week'?calendarDay(date).slice(5).split('-').reverse().join('.'):String(index+1);
  });
  return {labels,start,end:end.getTime()};
}

const totals = () => ({revenue:0,cost:0,count:0});
const metrics = ({revenue,cost,count}) => ({revenue,cost,profit:revenue-cost,average:count?revenue/count:0});
export function inventoryReport({products,orders,sales,transactions}, period='month', anchor=reportToday()) {
  const {start,end,labels}=timeBuckets(period,anchor);
  const buckets=labels.map(totals),total=totals();
  let completed=0,cancelled=0,newOrders=0,accepted=0;
  function entry(timestamp,revenue,cost) {
    const time=new Date(timestamp);
    if(!Number.isFinite(time.getTime()))return;
    const day=dayFormat.format(time);
    const localDay=Date.parse(day);
    if(!Number.isFinite(localDay)||localDay<start||localDay>=end)return;
    const index=period==='day'?Number(hourFormat.format(time)):period==='year'?Number(day.slice(5,7))-1:(localDay-start)/dayLength;
    const bucket=buckets[index];
    bucket.revenue+=revenue;bucket.cost+=cost;bucket.count++;
    total.revenue+=revenue;total.cost+=cost;total.count++;
  }
  const costOf=items=>items.reduce((sum,item)=>sum+item.cost*item.quantity,0);
  for(const order of orders) {
    if(order.status==='new')newOrders++;
    if(order.status==='accepted')accepted++;
    if(order.status==='cancelled')cancelled++;
    if(order.status!=='completed')continue;
    const before=total.count;
    entry(orderRevenueTimestamp(order),order.total+(order.delivery_fee||0)+(order.transfer_fee||0)-(order.balance_spent||0),costOf(order.items));
    if(total.count>before)completed++;
  }
  const salePayments=new Set();
  for(const sale of sales) {
    if(sale.transaction_id)salePayments.add('t'+sale.transaction_id);
    if(sale.posted)entry(documentTimestamp(sale),sale.total,costOf(sale.items));
  }
  for(const transaction of transactions) {
    if(transaction.type==='income'&&transaction.category==='Продажа'&&!salePayments.has(transaction.id)) {
      entry(transaction.created_at,transaction.amount,0);
    }
  }
  const warehouse={quantity:0,retail:0,cost:0,missingCost:0};
  for(const {stock,price,cost} of products) {
    warehouse.quantity+=stock;
    warehouse.retail+=stock*price;
    warehouse.cost+=stock*cost;
    if(stock>0&&cost===0)warehouse.missingCost++;
  }
  return {labels,buckets:buckets.map(metrics),metrics:metrics(total),warehouse,orders:{new:newOrders,accepted,completed,cancelled}};
}
