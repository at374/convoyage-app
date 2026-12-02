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

// Valhalla's use_tolls=0 is a preference, not an absolute prohibition.
// Reject routes with toll markers or insufficient route evidence.
function tollFreeSeconds(response) {
  const trip = response?.trip;
  if (!Number.isFinite(trip?.summary?.time) || trip.summary.time < 0 ||
      !Array.isArray(trip.legs) || !trip.legs.length) return null;
  if (trip.summary.has_toll === true) return null;
  for (const leg of trip.legs) {
    if (leg.summary?.has_toll === true || !Array.isArray(leg.maneuvers) ||
        !leg.maneuvers.length || leg.maneuvers.some(m => m.toll === true)) return null;
    if (trip.summary.has_toll !== false && leg.summary?.has_toll !== false) return null;
  }
  return trip.summary.time;
}
async function requestTollFreeSeconds(origin, destination, fetcher = fetch) {
  if (![origin,destination].every(p => p && Number.isFinite(p.lat) && Number.isFinite(p.lng) &&
      Math.abs(p.lat)<=90 && Math.abs(p.lng)<=180)) return null;
  const controller = new AbortController();
  const timer = setTimeout(()=>controller.abort(), 15000);
  try {
    const response = await fetcher('https://valhalla1.openstreetmap.de/route', {
      method:'POST', headers:{'Content-Type':'application/json'}, signal:controller.signal,
      body:JSON.stringify({locations:[origin,destination].map(p=>({lat:p.lat,lon:p.lng})),
        costing:'auto', costing_options:{auto:{use_tolls:0}}, directions_options:{units:'kilometers'}})
    });
    return response.ok ? tollFreeSeconds(await response.json()) : null;
  } catch (_) { return null; } finally { clearTimeout(timer); }
}

if (typeof module !== 'undefined' && module.exports) module.exports = {latestPickup,tollFreeSeconds,requestTollFreeSeconds};
if (typeof window !== 'undefined') window.CPDeliveryDeadline = {latestPickup,tollFreeSeconds,requestTollFreeSeconds};
