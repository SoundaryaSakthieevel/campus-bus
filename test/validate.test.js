'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { validateRoute, validateQuery } = require('../lib/validate');

const valid = () => ({
  number: 'R9',
  origin: 'Erode',
  destination: 'Campus',
  departure: '06:15',
  arrival: '08:10',
  stops: [
    { name: 'Bus Stand', time: '06:15' },
    { name: 'Second Stop', time: '06:40' },
    { name: 'Third Stop', time: '07:10' },
  ],
});

test('accepts a valid route and fills defaults', () => {
  const { errors, value } = validateRoute(valid());
  assert.deepEqual(errors, []);
  assert.equal(value.name, 'Erode - Campus');
  assert.equal(value.status, 'available');
  assert.deepEqual(value.days, ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
  assert.equal(value.bus.type, 'Non-AC');
});

test('rejects bad times and missing fields', () => {
  const { errors } = validateRoute({ ...valid(), departure: '25:00', origin: '' });
  assert.ok(errors.some((e) => /Departure time/.test(e)));
  assert.ok(errors.some((e) => /Origin/.test(e)));
});

test('rejects arrival before departure', () => {
  const { errors } = validateRoute({ ...valid(), arrival: '06:00' });
  assert.ok(errors.some((e) => /after the departure/.test(e)));
});

test('requires at least one boarding point', () => {
  const { errors } = validateRoute({ ...valid(), stops: [] });
  assert.ok(errors.some((e) => /at least one boarding point/.test(e)));
});

test('boarding points must be in time order and within the trip', () => {
  const outOfOrder = validateRoute({
    ...valid(),
    stops: [
      { name: 'A', time: '07:00' },
      { name: 'B', time: '06:30' },
    ],
  });
  assert.ok(outOfOrder.errors.some((e) => /earlier than the previous/.test(e)));

  const outside = validateRoute({ ...valid(), stops: [{ name: 'A', time: '09:00' }] });
  assert.ok(outside.errors.some((e) => /between the departure and arrival/.test(e)));
});

test('rejects unknown status, day and bus type', () => {
  assert.ok(validateRoute({ ...valid(), status: 'broken' }).errors.length);
  assert.ok(validateRoute({ ...valid(), days: ['Funday'] }).errors.length);
  assert.ok(validateRoute({ ...valid(), bus: { type: 'Hovercraft' } }).errors.length);
});

test('rejects non-object input', () => {
  assert.ok(validateRoute(null).errors.length);
  assert.ok(validateRoute([]).errors.length);
});

test('query validation', () => {
  assert.deepEqual(validateQuery({ name: 'Asha', message: 'Is R1 running today?' }).errors, []);
  assert.ok(validateQuery({ name: 'A', message: 'Is R1 running today?' }).errors.length);
  assert.ok(validateQuery({ name: 'Asha', message: 'hi' }).errors.length);
  assert.ok(validateQuery({ name: 'Asha', email: 'nope', message: 'Is R1 running today?' }).errors.length);
});
