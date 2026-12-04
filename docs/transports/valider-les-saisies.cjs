const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const gtfs = require('../../transport-gtfs-index.js');

const dates = ['2026-12-11', '2026-12-12', '2026-12-19', '2026-12-20',
  '2026-12-26', '2027-03-19', '2027-03-20', '2027-03-26', '2027-03-27'];
const csv = (header, rows) => [header, ...rows.map(row => row.join(','))].join('\n');
const compact = date => date.replaceAll('-', '');
const seasonRow = (id, start, end, saturday) =>
  [id, 1, 1, 1, 1, 1, saturday, 1, compact(start), compact(end)];

const sharedStops = new Map();
const sharedTrips = [];
const sharedTimes = [];
const sharedCalendar = [];

for (const line of [1, 2, 3, 4, 5]) {
  const file = path.join(__dirname, `les-saisies-ligne-${line}-hiver-2026-2027.json`);
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const season = data.brochurePeriod ?? data.season;
  const names = [...new Set(data.directions.flatMap(direction => direction.stops))];
  const ids = new Map(names.map((name, index) => [name, `s${index}`]));
  const schedules = [];
  const stopTimes = [];

  for (const [direction, table] of data.directions.entries()) {
    for (const [number, course] of (table.courses ?? table.departures).entries()) {
      const times = course.times ?? course;
      const id = `${direction}-${number}`;
      const service = course.evening ? 'evening' : course.reinforcement ? 'extra' : 'base';
      assert.equal(times.length, table.stops.length, id);
      const calls = new Map();
      let previous = '';
      for (const [index, stop] of table.stops.entries()) {
        const time = times[index];
        if (time === null) continue;
        assert.match(time, /^(?:[01]\d|2[0-3]):[0-5]\d$/);
        assert.ok(time >= previous, `Ligne ${line}, course ${id}, arrêt ${stop}`);
        previous = time;
        calls.set(stop, time + ':00');
        stopTimes.push([id, time + ':00', time + ':00', ids.get(stop), index + 1]);
      }
      schedules.push({ id, service, direction, calls, stops: table.stops });
    }
  }

  const calendar = [seasonRow('base', season.start, season.end, 1)];
  if (data.evening) calendar.push(seasonRow('evening', season.start, data.evening.end, 1));
  if (data.reinforcement) calendar.push(seasonRow('extra', data.reinforcement.start, data.reinforcement.end, 0));
  const sharedIds = new Map();
  for (const [name, id] of ids) {
    if (!sharedStops.has(name)) sharedStops.set(name, `s${sharedStops.size}`);
    sharedIds.set(id, sharedStops.get(name));
  }
  sharedTrips.push(...schedules.map(s => [line, `${line}-${s.service}`, `${line}-${s.id}`, s.direction]));
  sharedTimes.push(...stopTimes.map(([id, arrival, departure, stop, sequence]) =>
    [`${line}-${id}`, arrival, departure, sharedIds.get(stop), sequence]));
  sharedCalendar.push(...calendar.map(([id, ...fields]) => [`${line}-${id}`, ...fields]));

  const files = {
    'stops.txt': csv('stop_id,stop_name', [...ids].map(([name, id]) => [id, name])),
    'routes.txt': csv('route_id,route_short_name,route_type', [[line, line, 3]]),
    'trips.txt': csv('route_id,service_id,trip_id,direction_id', schedules.map(s => [line, s.service, s.id, s.direction])),
    'stop_times.txt': csv('trip_id,arrival_time,departure_time,stop_id,stop_sequence', stopTimes),
    'calendar.txt': csv('service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date', calendar),
  };
  const index = gtfs.buildIndex(files);
  assert.equal(index.counts.trips, schedules.length);
  let checks = 0;
  for (const date of dates) {
    const active = schedules.filter(s => {
      if (date < season.start || date > season.end) return false;
      if (s.service === 'evening') return date <= data.evening.end;
      if (s.service === 'extra') {
        return date >= data.reinforcement.start && date <= data.reinforcement.end
          && new Date(date).getUTCDay() !== 6;
      }
      return true;
    });
    for (const [from, origin] of ids) for (const [to, destination] of ids) {
      if (from === to) continue;
      const expected = active.filter(s => s.calls.has(from) && s.calls.has(to)
        && s.stops.indexOf(from) < s.stops.indexOf(to))
        .map(s => [s.id, s.calls.get(from), s.calls.get(to)]).sort();
      const actual = gtfs.directTrips(files,index,date,origin,destination)
        .map(s => [s.tripId,s.departure,s.arrival]).sort();
      assert.deepEqual(actual, expected, `Ligne ${line} : ${date} ${from} → ${to}`);
      checks++;
    }
  }
  console.log(`Ligne ${line} : ${schedules.length} courses, ${checks} contrôles réussis`);
}

const network = {
  'stops.txt': csv('stop_id,stop_name', [...sharedStops].map(([name, id]) => [id, name])),
  'routes.txt': csv('route_id,route_short_name,route_type', [1, 2, 3, 4, 5].map(line => [line, line, 3])),
  'trips.txt': csv('route_id,service_id,trip_id,direction_id', sharedTrips),
  'stop_times.txt': csv('trip_id,arrival_time,departure_time,stop_id,stop_sequence', sharedTimes),
  'calendar.txt': csv('service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date', sharedCalendar),
};
const networkIndex = gtfs.buildIndex(network);
const signal = 'Les Saisies - Le Signal';
const valJoly = 'Hauteluce Domaine skiable Val Joly';
const planay = 'Bisanne 1500 - Le Planay';
const examples = [
  [planay, signal, 2, 1, '18:10', '18:40', '18:58', 19],
  [planay, signal, 2, 1, '19:10', '20:10', '20:25', 49],
  ['Le Col', valJoly, 3, 5, '09:15', '09:45', '10:20', 5],
  [valJoly, signal, 5, 3, '09:00', '09:15', '09:45', 5],
  ['Le Col', valJoly, 3, 5, '15:20', '15:50', '16:05', 5],
  [valJoly, signal, 5, 3, '15:35', '15:50', '16:20', 5],
];
let transfersChecked = 0;
for (const [from, to, firstLine, secondLine, departure, change, arrival, wait] of examples) {
  for (const date of ['2026-12-19', '2027-03-19', '2027-03-20', '2027-03-27']) {
    const active = date <= '2027-03-26' && (wait !== 49 || date <= '2027-03-19');
    for (const minimum of [wait, wait + 1]) {
      const journeys = gtfs.transferTrips(network, networkIndex, date, sharedStops.get(from), sharedStops.get(to), minimum);
      const found = journeys.some(j => j.transferMinutes === wait
        && j.legs[0].tripId.startsWith(firstLine + '-')
        && j.legs[1].tripId.startsWith(secondLine + '-')
        && j.legs[0].departure === departure + ':00'
        && j.legs[1].departure === change + ':00'
        && j.legs[1].arrival === arrival + ':00');
      assert.equal(found, active && minimum === wait, `${date} ${from} → ${to} à ${departure}`);
      transfersChecked++;
    }
  }
}
console.log(`${transfersChecked} contrôles de correspondance réussis`);
