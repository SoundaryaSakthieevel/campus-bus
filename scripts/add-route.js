'use strict';

// Adds a route to data/routes.json from the command line, with the same validation as the admin form.
//
//   npm run add-route -- --number R6 --origin Erode --destination Campus \
//     --departure 06:15 --arrival 08:10 \
//     --stop "Bus Stand@06:15" --stop "Perundurai Road@06:40" --stop "Kasipalayam@07:10"

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { parseArgs } = require('node:util');
const { validateRoute } = require('../lib/validate');

const { values } = parseArgs({
  options: {
    number: { type: 'string' },
    origin: { type: 'string' },
    destination: { type: 'string', default: 'Campus' },
    departure: { type: 'string' },
    arrival: { type: 'string' },
    return: { type: 'string', default: '' },
    stop: { type: 'string', multiple: true, default: [] },
    days: { type: 'string', default: 'Mon,Tue,Wed,Thu,Fri,Sat' },
    status: { type: 'string', default: 'available' },
    note: { type: 'string', default: '' },
    registration: { type: 'string', default: '' },
    type: { type: 'string', default: 'Non-AC' },
    capacity: { type: 'string', default: '' },
    driver: { type: 'string', default: '' },
  },
});

const stops = values.stop.map((s) => {
  const at = s.lastIndexOf('@');
  return at === -1 ? { name: s, time: '' } : { name: s.slice(0, at), time: s.slice(at + 1) };
});

const { errors, value } = validateRoute({
  number: values.number,
  origin: values.origin,
  destination: values.destination,
  departure: values.departure,
  arrival: values.arrival,
  returnDeparture: values.return,
  days: values.days.split(',').map((d) => d.trim()),
  status: values.status,
  note: values.note,
  bus: { registration: values.registration, type: values.type, capacity: values.capacity, driver: values.driver },
  stops,
});

if (errors.length) {
  console.error('Route not added:\n- ' + errors.join('\n- '));
  process.exit(1);
}

const file = process.env.ROUTES_FILE || path.join(__dirname, '..', 'data', 'routes.json');
const routes = JSON.parse(fs.readFileSync(file, 'utf8'));
if (routes.some((r) => r.number.toLowerCase() === value.number.toLowerCase())) {
  console.error(`Route not added: route number ${value.number} already exists.`);
  process.exit(1);
}

routes.push({ id: crypto.randomBytes(6).toString('hex'), ...value, updatedAt: new Date().toISOString() });
fs.writeFileSync(file, JSON.stringify(routes, null, 2) + '\n');
console.log(`Added route ${value.number}: ${value.origin} -> ${value.destination} with ${value.stops.length} boarding point(s).`);
