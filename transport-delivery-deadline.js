'use strict';
// Latest same-day pickup based exclusively on a verified toll-free road estimate.
function latestPickup({day, roadSeconds, pickupEnd, deliveryEnd, preparationMinutes = 0, fixedPickup} = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day || '') || !Number.isFinite(roadSeconds) || roadSeconds < 0 ||
      !Number.isFinite(preparationMinutes) || preparationMinutes < 0) return null;
  const guess = Date.parse(day + 'T15:00:00Z');
  if (!Number.isFinite(guess) || new Date(guess).toISOString().slice(0,10) !== day) return null;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {timeZone:'Europe/Paris', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23'}).formatToParts(new Date(guess)).map(p=>[p.type,p.value]));
  const local = Date.UTC(+parts.year,+parts.month-1,+parts.day,+parts.hour,+parts.minute);
  const ceiling = guess - (local - guess);
  const delivery = Date.parse(deliveryEnd || '');
  const pickup = Date.parse(pickupEnd || '');
  const fixed = Date.parse(fixedPickup || '');
  const limit = Math.min(ceiling, Number.isFinite(delivery) ? delivery : Infinity) - Math.ceil(roadSeconds/60)*60000 - preparationMinutes*60000;
  if (Number.isFinite(fixed)) return fixed <= limit ? new Date(fixed).toISOString() : null;
  const result = Math.min(limit, Number.isFinite(pickup) ? pickup : Infinity);
  return new Date(result).toISOString();
}
if (typeof module !== 'undefined' && module.exports) module.exports = {latestPickup};
if (typeof window !== 'undefined') window.CPDeliveryDeadline = {latestPickup};
