import { verifiedTelegramUser } from './telegram-auth.js';
import { serializeProductFlavors } from './product-flavors.js';
import { loadOrderHistory } from './order-history.js';
import { inventoryReport, periods, reportToday } from '../public/admin-report.js';

export function createAdminMiniapp(db, { token, storefrontToken, orderBotToken, ids, fail }) {
  const allowlist = new Set(ids.split(/[\s,]+/).filter(id=>/^[1-9][0-9]{0,15}$/.test(id)));
  const configured = token && token!==storefrontToken && token!==orderBotToken && allowlist.size;
  return function read({init_data, period='month', date=reportToday(), includeLists=true}) {
    if(!configured)fail(503,'Доступ к отчётам через Telegram ещё не настроен.');
    const user=verifiedTelegramUser(init_data,token);
    if(!user||!allowlist.has(String(user.id)))fail(403,'Доступ к отчётам закрыт.');
    if(typeof period!=='string'||!Object.hasOwn(periods,period)||typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||typeof includeLists!=='boolean') {
      fail(400,'Выберите период отчёта.');
    }
    const selectedDate=new Date(date+'T00:00:00Z');
    if(!Number.isFinite(selectedDate.getTime())||selectedDate.toISOString().slice(0,10)!==date)fail(400,'Выберите дату отчёта.');

    const products=db.prepare(`SELECT id,name,category,price,cost,stock,active,flavors,flavor_details
      FROM products WHERE deleted=0 ORDER BY sort_order,id DESC`).all();
    const {orders,transactions}=loadOrderHistory(db);
    const sales=db.prepare('SELECT id,created_at,total,posted,items,transaction_id FROM sales WHERE deleted=0')
      .all().map(row=>({...row,items:JSON.parse(row.items)}));
    const report=inventoryReport({products,orders,sales,transactions},period,date);
    if(!includeLists)return {report};

    const purchases=db.prepare('SELECT id,created_at,total,posted,transaction_id FROM purchases WHERE deleted=0').all();
    const linked=new Set([...purchases,...sales].filter(row=>row.transaction_id).map(row=>'t'+row.transaction_id));
    const journal=[
      ...purchases.map(row=>({label:'Закупка #'+row.id,type:'purchase',date:row.created_at,total:row.total,status:row.posted?'Проведён':'Черновик'})),
      ...sales.map(row=>({label:'Продажа #'+row.id,type:'sale',date:row.created_at,total:row.total,status:row.posted?'Проведён':'Черновик'})),
      ...orders.filter(row=>row.status==='completed').map(row=>({
        label:'Заказ #'+row.id,type:'sale',date:row.created_at,total:row.total+row.delivery_fee-row.balance_spent,status:'Выполнен'
      })),
      ...transactions.filter(row=>row.id.startsWith('t')&&!linked.has(row.id)).map(row=>({
        label:row.category||'Операция',type:row.category==='Списание'?'writeoff':row.type==='income'?'income':'expense',
        date:row.created_at,total:row.amount,status:'Записана'
      }))
    ].sort((a,b)=>b.date.localeCompare(a.date));
    return {report,products:products.map(serializeProductFlavors),journal};
  };
}
