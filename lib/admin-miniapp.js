import { isTelegramId, verifiedTelegramAdminId } from './telegram-auth.js';
import { serializeProductFlavors } from './product-flavors.js';
import { loadOrderHistory } from './order-history.js';
import { inventoryReport, periods, reportToday } from '../public/admin-report.js';

export const adminTelegramIds = value => new Set(value.split(/[\s,]+/).filter(isTelegramId));
const orderStatuses=['new','accepted','completed','cancelled'];
const transitions={new:['accepted','cancelled'],accepted:['completed','cancelled']};
const orderLabels={new:'Новый',accepted:'В работе',completed:'Выполнен',cancelled:'Отменён'};
const documentLabels={purchase:'Закупка',sale:'Продажа',writeoff:'Списание'};
const partyFields={purchase:'supplier',sale:'customer',writeoff:'reason'};

export function createAdminMiniapp(db, { botId, verificationKey, readers, operators, fail, str, num, documents, storefrontOrders, createProduct }) {
  const configured=isTelegramId(botId)&&(readers.size||operators.size);
  function authorize(init_data, requireOperator=false) {
    if(!configured)fail(503,'Доступ к админке через Telegram ещё не настроен.');
    const id=verifiedTelegramAdminId(init_data,botId,verificationKey);
    if(!id)fail(403,'Не удалось проверить вход. Откройте админку заново через меню её бота.');
    if(operators.has(id))return true;
    if(requireOperator||!readers.has(id))fail(403,'У этого аккаунта нет доступа к разделу.');
    return false;
  }
  function read({init_data, period='month', date=reportToday(), includeLists=true}) {
    const operator=authorize(init_data);
    if(typeof period!=='string'||!Object.hasOwn(periods,period)||typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||typeof includeLists!=='boolean') {
      fail(400,'Выберите период отчёта.');
    }
    const selectedDate=new Date(date+'T00:00:00Z');
    if(!Number.isFinite(selectedDate.getTime())||selectedDate.toISOString().slice(0,10)!==date)fail(400,'Выберите дату отчёта.');

    const products=db.prepare(`SELECT id,name,sku,category,price,cost,stock,active,flavors,flavor_details
      FROM products WHERE deleted=0 ORDER BY sort_order,id DESC`).all();
    const {orders,transactions}=loadOrderHistory(db);
    const sales=db.prepare('SELECT id,customer,created_at,total,posted,items,transaction_id FROM sales WHERE deleted=0')
      .all().map(row=>({...row,items:JSON.parse(row.items)}));
    const report=inventoryReport({products,orders,sales,transactions},period,date);
    if(!includeLists)return {report};

    const purchases=db.prepare('SELECT id,supplier,created_at,total,posted,transaction_id FROM purchases WHERE deleted=0').all();
    const writeoffs=db.prepare('SELECT id,reason,created_at,total,posted FROM writeoffs WHERE deleted=0').all();
    const linked=new Set([...purchases,...sales].filter(row=>row.transaction_id).map(row=>'t'+row.transaction_id));
    const entry=(kind,row)=>({label:documentLabels[kind]+' #'+row.id,type:kind,date:row.created_at,total:row.total,
      status:row.posted?'Проведён':'Черновик',...(operator?{document_id:row.id,party:row[partyFields[kind]]}:{} )});
    const journal=[
      ...purchases.map(row=>entry('purchase',row)),
      ...sales.map(row=>entry('sale',row)),
      ...writeoffs.map(row=>entry('writeoff',row)),
      ...orders.filter(row=>operator||row.status==='completed').map(row=>({
        label:'Заказ #'+row.id,type:'sale',date:row.created_at,total:row.total+row.delivery_fee-row.balance_spent,
        status:orderLabels[row.status]??row.status,...(operator?{party:row.customer_name}:{})
      })),
      ...transactions.filter(row=>row.id.startsWith('t')&&!linked.has(row.id)).map(row=>({
        label:row.category||'Операция',type:row.category==='Списание'?'writeoff':row.type==='income'?'income':'expense',
        date:row.created_at,total:row.amount,status:'Записана'
      }))
    ].sort((a,b)=>b.date.localeCompare(a.date));
    const lists={report,products:products.map(serializeProductFlavors),journal};
    if(operator){
      lists.operator=true;
      lists.suppliers=db.prepare('SELECT id,name,contact FROM suppliers ORDER BY name').all();
    }
    return lists;
  }
  function orders({init_data,status='new',before_id}) {
    authorize(init_data,true);
    if(!orderStatuses.includes(status))fail(400,'Неизвестный статус заказа.');
    const before=before_id===undefined?Number.MAX_SAFE_INTEGER:num(before_id,'Номер заказа',Number.MAX_SAFE_INTEGER);
    const rows=db.prepare(`SELECT o.id,o.status,o.created_at,o.delivery,o.address,o.meeting_date,o.delivery_fee,o.balance_spent,
      c.name,c.username,c.telegram_id FROM orders o JOIN customers c ON c.id=o.customer_id
      WHERE o.deleted=0 AND o.status=? AND o.id<? ORDER BY o.id DESC LIMIT 41`).all(status,before);
    const pageRows=rows.slice(0,40),itemsByOrder=new Map(pageRows.map(row=>[row.id,[]]));
    if(pageRows.length){
      const items=db.prepare(`SELECT order_id,name,price,quantity FROM order_items
        WHERE order_id IN (${pageRows.map(()=>'?').join(',')}) ORDER BY id`).all(...itemsByOrder.keys());
      for(const {order_id,...item} of items)itemsByOrder.get(order_id).push(item);
    }
    const page=pageRows.map(row=>{
      const items=itemsByOrder.get(row.id);
      return {...row,items,total:items.reduce((sum,item)=>sum+item.price*item.quantity,0)+row.delivery_fee-row.balance_spent};
    });
    const counts=Object.fromEntries(db.prepare('SELECT status,COUNT(*) AS count FROM orders WHERE deleted=0 GROUP BY status').all()
      .map(row=>[row.status,row.count]));
    return {orders:page,counts,next:rows.length>40?page.at(-1).id:null};
  }
  function getDocument({init_data,kind,id}) {
    authorize(init_data,true);
    if(typeof kind!=='string'||!Object.hasOwn(documentLabels,kind))fail(400,'Неизвестный тип документа.');
    const row=documents.get(kind,num(id,'Номер документа'));
    if(!row)fail(404,'Документ не найден.');
    return {id:row.id,posted:Boolean(row.posted),date:row.created_at,party:row[partyFields[kind]],comment:row.comment,
      total:row.total,paid:row.paid,items:JSON.parse(row.items)};
  }
  function action({init_data,action,payload}) {
    authorize(init_data,true);
    if(!payload||typeof payload!=='object'||Array.isArray(payload))fail(400,'Проверьте данные операции.');
    if(action==='order'){
      if(typeof payload.from!=='string'||!Object.hasOwn(transitions,payload.from)||!transitions[payload.from].includes(payload.status))fail(400,'Недопустимое изменение статуса.');
      storefrontOrders.update(num(payload.id,'Номер заказа'),payload.status,false,payload.from);
      return {ok:true};
    }
    if(action==='product'){
      str(payload.request_key,'Ключ товара',80);
      return createProduct({...payload,stock:0,active:true,description:payload.description??''});
    }
    if(action==='supplier') {
      const key=str(payload.request_key,'Ключ поставщика',80),name=str(payload.name,'Поставщик');
      const contact=str(payload.contact??'','Контакты',200,false);
      const saved=db.prepare('SELECT id FROM suppliers WHERE request_key=?').get(key);
      if(saved)return {id:saved.id,repeated:true};
      const added=db.prepare('INSERT INTO suppliers(name,name_key,contact,request_key) VALUES (?,?,?,?) ON CONFLICT(name_key) DO NOTHING')
        .run(name,name.normalize('NFC').toLocaleLowerCase('ru'),contact,key);
      if(!added.changes)fail(409,'Поставщик с таким названием уже существует.');
      return {id:Number(added.lastInsertRowid)};
    }
    if(action==='document'||action==='post-draft'){
      const {kind}=payload;
      if(typeof kind!=='string'||!Object.hasOwn(documentLabels,kind))fail(400,'Неизвестный тип документа.');
      if(action==='document')return documents.save(kind,null,payload);
      const id=num(payload.id,'Номер документа'),row=documents.get(kind,id);
      if(!row)fail(404,'Документ не найден.');
      if(row.posted)return {id,repeated:true};
      return documents.save(kind,id,{...row,posted:true,items:JSON.parse(row.items)});
    }
    fail(400,'Неизвестное действие.');
  }
  return {read,orders,getDocument,action};
}
