export const loyaltyDefaults = Object.freeze({ mode: 'percent', percent: 5, maxSpendPercent: 50 });

export function orderCashback(loyalty, subtotal, items) {
  return loyalty.mode === 'per_item'
    ? items.reduce((sum, item) => sum + (item.cashback_points ?? 0) * item.quantity, 0)
    : Math.floor(subtotal * Math.round(loyalty.percent * 100) / 10000);
}
