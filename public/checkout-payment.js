export const paymentDefaults = Object.freeze({ cash: true, transfer: true, mode: 'per_item', value: 50 });

export const paymentLabels = Object.freeze({ cash: 'Наличными', transfer: 'Переводом' });

export function availablePayments(settings) {
  return Object.keys(paymentLabels).filter(method => settings[method]);
}

export function transferCommission(settings, subtotal, units) {
  if (settings.mode === 'percent') {
    // Convert the rate to hundredths of a percent before rounding the result to whole rubles.
    return Math.round(subtotal * Math.round(settings.value * 100) / 10000);
  }
  return units * settings.value;
}
