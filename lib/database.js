import { deliveryDefaults } from '../public/checkout-delivery.js';
import { loyaltyDefaults } from '../public/checkout-loyalty.js';
import { paymentDefaults } from '../public/checkout-payment.js';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function openDatabase(path) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS admins (id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL, password TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS admin_telegram_links (
      admin_id INTEGER PRIMARY KEY REFERENCES admins(id) ON DELETE CASCADE,
      bot_id TEXT NOT NULL, telegram_id INTEGER NOT NULL, username TEXT NOT NULL DEFAULT '',
      UNIQUE(bot_id, telegram_id)
    );
    CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, admin_id INTEGER REFERENCES admins(id), csrf TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS products (id INTEGER PRIMARY KEY, name TEXT NOT NULL, sku TEXT UNIQUE NOT NULL, category TEXT NOT NULL, price INTEGER NOT NULL, cost INTEGER NOT NULL, stock INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1, image TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS customers (id INTEGER PRIMARY KEY, name TEXT NOT NULL, username TEXT NOT NULL, email TEXT NOT NULL, city TEXT NOT NULL, banned INTEGER NOT NULL DEFAULT 0, joined TEXT NOT NULL, referral_code TEXT UNIQUE NOT NULL);
    CREATE TABLE IF NOT EXISTS orders (id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers(id), status TEXT NOT NULL, delivery TEXT NOT NULL, address TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS order_items (id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), product_id INTEGER NOT NULL REFERENCES products(id), name TEXT NOT NULL, quantity INTEGER NOT NULL, price INTEGER NOT NULL, cost INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS reviews (id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers(id), product_id INTEGER NOT NULL REFERENCES products(id), rating INTEGER NOT NULL, text TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS transactions (id INTEGER PRIMARY KEY, type TEXT NOT NULL, category TEXT NOT NULL, description TEXT NOT NULL, amount INTEGER NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS referrals (id INTEGER PRIMARY KEY, inviter_id INTEGER REFERENCES customers(id), invitee_id INTEGER UNIQUE REFERENCES customers(id), rewarded INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS banners (id INTEGER PRIMARY KEY, title TEXT NOT NULL, subtitle TEXT NOT NULL, color TEXT NOT NULL, link TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS purchases (id INTEGER PRIMARY KEY, supplier TEXT NOT NULL, store TEXT NOT NULL, posted INTEGER NOT NULL, paid INTEGER NOT NULL, total INTEGER NOT NULL, comment TEXT NOT NULL, items TEXT NOT NULL, created_at TEXT NOT NULL, request_key TEXT UNIQUE NOT NULL);
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_orders_customer ON orders(customer_id);
    CREATE INDEX IF NOT EXISTS idx_items_order ON order_items(order_id);
  `);
  // Additive migrations preserve existing data and linked order history.
  const addColumn=(table,name,definition)=>{const added=!db.prepare(`PRAGMA table_info(${table})`).all().some(c=>c.name===name);if(added)db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);return added;};
  addColumn('products','sort_order','INTEGER NOT NULL DEFAULT 100');
  addColumn('products','image_fit',"TEXT NOT NULL DEFAULT 'auto'");
  addColumn('products','short_description',"TEXT NOT NULL DEFAULT ''");
  addColumn('products','card_badge',"TEXT NOT NULL DEFAULT ''");
  addColumn('products','cashback_points','INTEGER NOT NULL DEFAULT 0');
  addColumn('products','views','INTEGER NOT NULL DEFAULT 0');
  addColumn('products','deleted','INTEGER NOT NULL DEFAULT 0');
  addColumn('customers','phone',"TEXT NOT NULL DEFAULT ''");
  addColumn('customers','status',"TEXT NOT NULL DEFAULT 'active'");
  addColumn('customers','deleted','INTEGER NOT NULL DEFAULT 0');
  addColumn('customers','balance','INTEGER NOT NULL DEFAULT 0');
  addColumn('banners','image',"TEXT NOT NULL DEFAULT ''");
  addColumn('banners','description',"TEXT NOT NULL DEFAULT ''");
  addColumn('purchases','transaction_id','INTEGER REFERENCES transactions(id)');
  addColumn('products','create_key','TEXT');
  addColumn('products','flavors',"TEXT NOT NULL DEFAULT '[]'");
  addColumn('products','flavor_details',"TEXT NOT NULL DEFAULT '{}'");
  addColumn('order_items','stock_flavor','TEXT');
  if(addColumn('products','visible','INTEGER NOT NULL DEFAULT 1'))db.exec('UPDATE products SET visible=CASE WHEN stock>0 THEN 1 ELSE 0 END');
  addColumn('purchases','deleted','INTEGER NOT NULL DEFAULT 0');
  addColumn('purchases','posted_at','TEXT');
  addColumn('transactions','deleted','INTEGER NOT NULL DEFAULT 0');
  addColumn('orders','deleted','INTEGER NOT NULL DEFAULT 0');
  addColumn('customers','telegram_id','INTEGER');
  addColumn('orders','request_key','TEXT');
  addColumn('orders','stock_managed','INTEGER NOT NULL DEFAULT 0');
  addColumn('orders','reserved','INTEGER NOT NULL DEFAULT 0');
  addColumn('orders','balance_spent','INTEGER NOT NULL DEFAULT 0');
  addColumn('orders','balance_reserved','INTEGER NOT NULL DEFAULT 0');
  addColumn('orders','completed_at','TEXT');
  addColumn('orders','meeting_date','TEXT');
  addColumn('orders','delivery_fee','INTEGER NOT NULL DEFAULT 0');
  addColumn('orders','payment_method',"TEXT NOT NULL DEFAULT 'cash'");
  addColumn('orders','transfer_fee','INTEGER NOT NULL DEFAULT 0');
  addColumn('orders','cashback_due','INTEGER');
  addColumn('reviews','order_id','INTEGER REFERENCES orders(id)');
  addColumn('reviews','author_name',"TEXT NOT NULL DEFAULT ''");
  addColumn('reviews','request_key','TEXT');
  db.exec(`
    UPDATE orders SET completed_at=created_at WHERE status='completed' AND completed_at IS NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_reviews_purchase ON reviews(customer_id,order_id,product_id) WHERE order_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_reviews_request ON reviews(customer_id,request_key) WHERE request_key IS NOT NULL;
    CREATE TABLE IF NOT EXISTS review_media(id TEXT PRIMARY KEY,customer_id INTEGER NOT NULL REFERENCES customers(id),order_id INTEGER NOT NULL REFERENCES orders(id),product_id INTEGER NOT NULL REFERENCES products(id),review_id INTEGER REFERENCES reviews(id),content_type TEXT NOT NULL,size INTEGER NOT NULL,created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_review_media_review ON review_media(review_id);
    CREATE INDEX IF NOT EXISTS idx_review_media_draft ON review_media(customer_id,order_id,product_id,review_id,created_at);
    CREATE TABLE IF NOT EXISTS balance_operations(id INTEGER PRIMARY KEY,customer_id INTEGER NOT NULL REFERENCES customers(id),order_id INTEGER NOT NULL REFERENCES orders(id),kind TEXT NOT NULL,amount INTEGER NOT NULL,created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_balance_operations_order ON balance_operations(order_id,id);
    CREATE TABLE IF NOT EXISTS customer_balance_adjustments(id INTEGER PRIMARY KEY,customer_id INTEGER NOT NULL REFERENCES customers(id),admin_id INTEGER NOT NULL REFERENCES admins(id),old_balance INTEGER NOT NULL,new_balance INTEGER NOT NULL,amount INTEGER NOT NULL,request_key TEXT UNIQUE NOT NULL,created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_customer_balance_adjustments ON customer_balance_adjustments(customer_id,id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_telegram ON customers(telegram_id) WHERE telegram_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_request ON orders(customer_id,request_key) WHERE request_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_orders_new ON orders(id) WHERE status='new' AND deleted=0;
    CREATE TABLE IF NOT EXISTS order_notifications(order_id INTEGER PRIMARY KEY REFERENCES orders(id),messages TEXT NOT NULL,sent_count INTEGER NOT NULL DEFAULT 0,attempts INTEGER NOT NULL DEFAULT 0,next_attempt_at INTEGER NOT NULL DEFAULT 0,delivered_at TEXT,last_error TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS order_push_devices (
      id TEXT PRIMARY KEY, admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
      endpoint TEXT NOT NULL, public_key TEXT NOT NULL, auth_secret TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS order_push_deliveries (
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      device_id TEXT NOT NULL REFERENCES order_push_devices(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL, next_attempt_at INTEGER NOT NULL DEFAULT 0,
      attempts INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(order_id, device_id)
    );
    CREATE INDEX IF NOT EXISTS idx_order_push_device ON order_push_deliveries(device_id);
    CREATE TABLE IF NOT EXISTS order_bot_managers(bot_key TEXT NOT NULL,telegram_id INTEGER NOT NULL,username TEXT NOT NULL,chat_id TEXT NOT NULL,PRIMARY KEY(bot_key,telegram_id),UNIQUE(bot_key,username));
    CREATE TABLE IF NOT EXISTS order_notification_deliveries(order_id INTEGER NOT NULL REFERENCES orders(id),chat_id TEXT NOT NULL,sent_count INTEGER NOT NULL DEFAULT 0,attempts INTEGER NOT NULL DEFAULT 0,next_attempt_at INTEGER NOT NULL DEFAULT 0,delivered_at TEXT,last_error TEXT NOT NULL DEFAULT '',PRIMARY KEY(order_id,chat_id));
    CREATE TABLE IF NOT EXISTS sales(id INTEGER PRIMARY KEY,customer TEXT NOT NULL,posted INTEGER NOT NULL,paid INTEGER NOT NULL,total INTEGER NOT NULL,comment TEXT NOT NULL,items TEXT NOT NULL,created_at TEXT NOT NULL,posted_at TEXT,request_key TEXT UNIQUE NOT NULL,transaction_id INTEGER REFERENCES transactions(id),deleted INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS writeoffs(id INTEGER PRIMARY KEY,reason TEXT NOT NULL,posted INTEGER NOT NULL,paid INTEGER NOT NULL,total INTEGER NOT NULL,comment TEXT NOT NULL,items TEXT NOT NULL,created_at TEXT NOT NULL,posted_at TEXT,request_key TEXT UNIQUE NOT NULL,transaction_id INTEGER REFERENCES transactions(id),deleted INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS suppliers(id INTEGER PRIMARY KEY,name TEXT NOT NULL,name_key TEXT UNIQUE NOT NULL,contact TEXT NOT NULL,request_key TEXT UNIQUE NOT NULL);
    CREATE TABLE IF NOT EXISTS product_views(product_id INTEGER NOT NULL REFERENCES products(id),visitor_hash TEXT NOT NULL,view_day TEXT NOT NULL,PRIMARY KEY(product_id,visitor_hash,view_day));
    CREATE TRIGGER IF NOT EXISTS products_visibility_insert AFTER INSERT ON products BEGIN UPDATE products SET visible=CASE WHEN NEW.stock>0 THEN 1 ELSE 0 END WHERE id=NEW.id; END;
    CREATE TRIGGER IF NOT EXISTS products_visibility_stock AFTER UPDATE OF stock ON products WHEN NEW.stock!=OLD.stock BEGIN UPDATE products SET visible=CASE WHEN NEW.stock>0 THEN 1 ELSE 0 END WHERE id=NEW.id; END;
    UPDATE purchases SET posted_at=created_at WHERE posted=1 AND posted_at IS NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_products_create_key ON products(create_key) WHERE create_key IS NOT NULL;
    CREATE TABLE IF NOT EXISTS product_images (
      id TEXT PRIMARY KEY,
      product_id INTEGER REFERENCES products(id),
      position INTEGER NOT NULL DEFAULT 0,
      data TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_product_images_product ON product_images(product_id,position);
    CREATE INDEX IF NOT EXISTS idx_product_images_listing ON product_images(product_id,position,id);
    CREATE INDEX IF NOT EXISTS idx_reviews_product_status ON reviews(product_id,status);
    CREATE INDEX IF NOT EXISTS idx_reviews_customer ON reviews(customer_id,id);
    CREATE INDEX IF NOT EXISTS idx_products_catalog ON products(deleted,active,sort_order,id);
    CREATE INDEX IF NOT EXISTS idx_transactions_purchase_match ON transactions(type,category,description,amount);
  `);
  addColumn('referrals','reward_percent','INTEGER');
  addColumn('referrals','reward_amount','INTEGER NOT NULL DEFAULT 0');
  db.exec('CREATE INDEX IF NOT EXISTS idx_referrals_inviter ON referrals(inviter_id,created_at)');
  addColumn('customer_balance_adjustments','reason',"TEXT NOT NULL DEFAULT ''");
  db.exec(`CREATE TABLE IF NOT EXISTS storefront_bot_messages (
    id INTEGER PRIMARY KEY, bot_id TEXT NOT NULL, chat_id TEXT NOT NULL,
    payload TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_storefront_messages_chat ON storefront_bot_messages(bot_id,chat_id,id);`);
  db.exec(`
    CREATE TABLE IF NOT EXISTS broadcast_subscribers (
      bot_id TEXT NOT NULL, chat_id INTEGER NOT NULL, PRIMARY KEY(bot_id,chat_id)
    );
    CREATE TABLE IF NOT EXISTS broadcasts (
      id INTEGER PRIMARY KEY, bot_id TEXT NOT NULL, request_key TEXT NOT NULL UNIQUE,
      audience TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, image TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS broadcast_deliveries (
      broadcast_id INTEGER NOT NULL REFERENCES broadcasts(id), chat_id INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued', claimed_at INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(broadcast_id,chat_id)
    );
    CREATE INDEX IF NOT EXISTS idx_broadcast_deliveries_status
      ON broadcast_deliveries(status,broadcast_id,chat_id);
  `);
  addColumn('purchases','document_date','TEXT');
  addColumn('sales','document_date','TEXT');
  const insertSetting = db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO NOTHING');
  insertSetting.run('shop', JSON.stringify({name:'',headline:'',description:'',phone:'',address:'',hours:''}));
  insertSetting.run('referral', JSON.stringify({enabled:false,bonus:100,percent:5,minPayout:0}));
  const referral=JSON.parse(db.prepare('SELECT value FROM settings WHERE key=?').get('referral').value);
  if(!Object.hasOwn(referral,'percent')){
    if(referral.bonus===0&&referral.minPayout===0)referral.bonus=100;
    referral.bonus??=100;referral.percent=5;
    db.prepare('UPDATE settings SET value=? WHERE key=?').run(JSON.stringify(referral),'referral');
  }
  insertSetting.run('payment',JSON.stringify(paymentDefaults));
  insertSetting.run('delivery',JSON.stringify(deliveryDefaults));
  insertSetting.run('loyalty',JSON.stringify(loyaltyDefaults));
  insertSetting.run('texts','{}');
  insertSetting.run('categories',JSON.stringify([]));
  // Link historical purchase payments only when the existing record is unambiguous.
  db.exec(`UPDATE purchases SET transaction_id=(
    SELECT MIN(t.id) FROM transactions t WHERE t.type='expense' AND t.category='Закупка'
      AND t.description='Закупка #'||purchases.id||' · '||purchases.supplier AND t.amount=purchases.paid
  ) WHERE posted=1 AND paid>0 AND transaction_id IS NULL AND (
    SELECT COUNT(*) FROM transactions t WHERE t.type='expense' AND t.category='Закупка'
      AND t.description='Закупка #'||purchases.id||' · '||purchases.supplier AND t.amount=purchases.paid
  )=1`);
  return db;
}
