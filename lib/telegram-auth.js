import { createHmac, createPublicKey, timingSafeEqual, verify } from 'node:crypto';

// Telegram's production Ed25519 key in SPKI format.
// https://core.telegram.org/bots/webapps#validating-data-for-third-party-use
const telegramPublicKey=createPublicKey({
  key:Buffer.from('302a300506032b6570032100'+'e7bf03a2fa4602af4580703d88dda5bb59f32ed8b02a56c187fe7d34caed242d','hex'),
  format:'der',type:'spki'
});

export const isTelegramId = id => /^[1-9][0-9]{0,15}$/.test(id) && Number.isSafeInteger(Number(id));

export function verifiedTelegramAdminId(initData,botId,publicKey=telegramPublicKey) {
  if(!isTelegramId(botId)||typeof initData!=='string'||initData.length>20000)return null;
  try {
    const fields=new URLSearchParams(initData);
    const signature=fields.get('signature')??'';
    if(!/^[A-Za-z0-9_-]{86}(?:==)?$/.test(signature)||new Set(fields.keys()).size!==fields.size)return null;
    const authDate=Number(fields.get('auth_date')??NaN);
    const age=Date.now()/1000-authDate;
    if(!Number.isSafeInteger(authDate)||age < -60||age>86400)return null;
    fields.delete('hash');
    fields.delete('signature');
    if([...fields].some(([key,value])=>!key||/[=\r\n]/.test(key)||/[\r\n]/.test(value)))return null;
    fields.sort();
    const data=botId+':WebAppData\n'+[...fields].map(([key,value])=>key+'='+value).join('\n');
    if(!verify(null,Buffer.from(data),publicKey,Buffer.from(signature,'base64url')))return null;
    const id=JSON.parse(fields.get('user'))?.id;
    return Number.isSafeInteger(id)&&id>0?String(id):null;
  } catch {return null;}
}

// initDataUnsafe is presentation data; orders require the signed initData string.
export function verifiedTelegramUser(initData, botToken) {
  if (!botToken || typeof initData !== 'string' || initData.length > 20000) return null;
  try {
    const fields = new URLSearchParams(initData), signature = fields.get('hash');
    if (new Set([...fields.keys()]).size !== [...fields.keys()].length || !/^[a-f0-9]{64}$/.test(signature || '')) return null;
    const authDate = Number(fields.get('auth_date')), age = Date.now() / 1000 - authDate;
    if (!Number.isSafeInteger(authDate) || age < -60 || age > 86400) return null;
    fields.delete('hash');
    const text = [...fields].sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => `${key}=${value}`).join('\n');
    const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
    if (!timingSafeEqual(createHmac('sha256', secret).update(text).digest(), Buffer.from(signature, 'hex'))) return null;
    const user = JSON.parse(fields.get('user'));
    if (!Number.isSafeInteger(user?.id) || user.id <= 0) return null;
    return { id: user.id, first_name: String(user.first_name || '').slice(0, 100), last_name: String(user.last_name || '').slice(0, 100), username: String(user.username || '').slice(0, 80), ...(fields.has('start_param') ? {start_param:fields.get('start_param')} : {}) };
  } catch { return null; }
}
