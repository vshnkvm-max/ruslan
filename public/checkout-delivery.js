export const deliveryDefaults = Object.freeze({ fee: 100, addressFee: null, freeFrom: null });

export function deliveryPrice(method, subtotal, settings = deliveryDefaults) {
  if (method !== 'metro' && method !== 'address') return 0;
  if (settings.freeFrom !== null && subtotal >= settings.freeFrom) return 0;
  return method === 'metro' ? settings.fee : settings.addressFee;
}
