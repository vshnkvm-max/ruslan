const moscowDay = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit'
});

export const documentParties = Object.freeze({ purchase: 'Оптовый магазин', sale: 'Розничный покупатель' });

export function documentDay(timestamp = Date.now()) {
  return moscowDay.format(new Date(timestamp));
}

export function documentTimestamp({ document_date, created_at }) {
  if (!document_date || document_date === documentDay(created_at)) return created_at;
  return new Date(document_date + 'T00:00:00+03:00').toISOString();
}

export function orderRevenueTimestamp({ completed_at, created_at, meeting_date }) {
  if (completed_at && completed_at !== created_at) return completed_at;
  return documentTimestamp({ document_date: meeting_date, created_at });
}
