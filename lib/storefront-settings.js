export const messageFields = ['welcome', 'placed', 'accepted', 'completed', 'cancelled'];

export function checkoutSettings(body, fail) {
  const { cash, transfer, mode, value } = body;
  if (typeof cash !== 'boolean' || typeof transfer !== 'boolean' || !(cash || transfer)) {
    fail(400, 'Оставьте хотя бы один способ оплаты.');
  }
  if (mode !== 'percent' && mode !== 'per_item') fail(400, 'Выберите тип комиссии.');
  const percent = mode === 'percent';
  const limit = percent ? 100 : 100000;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > limit ||
      (percent ? Math.round(value * 100) / 100 !== value : !Number.isInteger(value))) {
    fail(400, percent ? 'Укажите процент от 0 до 100 (до двух знаков после запятой).' : 'Укажите целую сумму от 0 до 100 000 ₽.');
  }
  return { cash, transfer, mode, value };
}

export function messageSettings(body, fail) {
  function field(key, max) {
    const value = body[key] ?? '';
    if (typeof value !== 'string' || value.length > max || !value.isWellFormed() || value.includes('\0')) {
      fail(400, `Проверьте текст сообщения или кнопки. Максимум ${max} символов.`);
    }
    return value.trim();
  }
  const texts = Object.fromEntries(messageFields.map(key => [key, field(key, 2000)]));
  const welcomeButton = body.welcomeButton === true;
  const welcomeButtonLabel = field('welcomeButtonLabel', 64);
  const welcomeButtonUrl = field('welcomeButtonUrl', 2048);
  if (welcomeButton || welcomeButtonUrl) {
    const url = URL.parse(welcomeButtonUrl);
    if (!url || url.protocol !== 'https:' || url.username || url.password) {
      fail(400, 'Укажите HTTPS-ссылку на витрину для кнопки в боте.');
    }
  }
  return { ...texts, welcomeButton, welcomeButtonLabel, welcomeButtonUrl };
}
