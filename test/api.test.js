'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer } = require('../server');

const PASSWORD = 'test-password';
let server;
let base;
let tmp;
let token;

async function call(method, url, { body, auth = true } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (auth && token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(base + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { status: res.status, json, text, headers: res.headers };
}

test.before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bus-test-'));
  const routesFile = path.join(tmp, 'routes.json');
  fs.copyFileSync(path.join(__dirname, '..', 'data', 'routes.json'), routesFile);
  server = createServer({ routesFile, queriesFile: path.join(tmp, 'queries.json'), adminPassword: PASSWORD, secret: 'test-secret' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(tmp, { recursive: true, force: true });
});

const newRoute = () => ({
  number: 'R6',
  origin: 'Erode',
  destination: 'Campus',
  departure: '06:15',
  arrival: '08:10',
  stops: [
    { name: 'Erode Bus Stand', time: '06:15' },
    { name: 'Perundurai Road', time: '06:40' },
    { name: 'Kasipalayam', time: '07:10' },
  ],
});

test('health check', async () => {
  const r = await call('GET', '/api/health');
  assert.equal(r.status, 200);
  assert.equal(r.json.status, 'ok');
  assert.ok(r.json.routes >= 1);
});

test('students can list routes, sorted by number', async () => {
  const r = await call('GET', '/api/routes', { auth: false });
  assert.equal(r.status, 200);
  const numbers = r.json.map((x) => x.number);
  assert.deepEqual(numbers, [...numbers].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })));
  assert.ok(r.json[0].stops.length >= 1);
});

test('search by route number (case-insensitive) and by boarding point', async () => {
  const byNumber = await call('GET', '/api/routes?q=r2', { auth: false });
  assert.equal(byNumber.json.length, 1);
  assert.equal(byNumber.json[0].number, 'R2');

  const byStop = await call('GET', '/api/routes?q=toll', { auth: false });
  assert.deepEqual(byStop.json.map((x) => x.number), ['R2']);

  const none = await call('GET', '/api/routes?q=zzz', { auth: false });
  assert.deepEqual(none.json, []);
});

test('filter by availability status', async () => {
  const r = await call('GET', '/api/routes?status=unavailable', { auth: false });
  assert.ok(r.json.length >= 1);
  assert.ok(r.json.every((x) => x.status === 'unavailable'));
});

test('get a single route and 404 for unknown ids', async () => {
  const list = await call('GET', '/api/routes', { auth: false });
  const one = await call('GET', `/api/routes/${list.json[0].id}`, { auth: false });
  assert.equal(one.status, 200);
  assert.equal(one.json.number, list.json[0].number);
  assert.equal((await call('GET', '/api/routes/nope', { auth: false })).status, 404);
});

test('admin endpoints reject anonymous and wrong-password requests', async () => {
  assert.equal((await call('POST', '/api/routes', { body: newRoute(), auth: false })).status, 401);
  assert.equal((await call('DELETE', '/api/routes/anything', { auth: false })).status, 401);
  assert.equal((await call('GET', '/api/queries', { auth: false })).status, 401);
  assert.equal((await call('POST', '/api/admin/login', { body: { password: 'wrong' }, auth: false })).status, 401);
  assert.equal((await call('POST', '/api/routes', { body: newRoute(), auth: false })).status, 401);
});

test('tampered tokens are rejected', async () => {
  const login = await call('POST', '/api/admin/login', { body: { password: PASSWORD }, auth: false });
  assert.equal(login.status, 200);
  const [payload] = login.json.token.split('.');
  const res = await fetch(`${base}/api/queries`, { headers: { Authorization: `Bearer ${payload}.AAAA` } });
  assert.equal(res.status, 401);
  token = login.json.token;
});

test('admin: add the Erode -> Campus route with three boarding points', async () => {
  const created = await call('POST', '/api/routes', { body: newRoute() });
  assert.equal(created.status, 201);
  assert.equal(created.json.stops.length, 3);
  assert.equal(created.json.name, 'Erode - Campus');

  const search = await call('GET', '/api/routes?q=R6', { auth: false });
  assert.equal(search.json.length, 1);
  assert.equal(search.json[0].origin, 'Erode');
});

test('admin: duplicate route numbers and invalid data are rejected', async () => {
  const dup = await call('POST', '/api/routes', { body: { ...newRoute(), number: 'r6' } });
  assert.equal(dup.status, 409);

  const bad = await call('POST', '/api/routes', { body: { ...newRoute(), number: 'R7', departure: '9pm', stops: [] } });
  assert.equal(bad.status, 400);
  assert.ok(bad.json.details.length >= 2);
});

test('admin: modify departure timing and boarding points (PATCH and PUT)', async () => {
  const route = (await call('GET', '/api/routes?q=R6', { auth: false })).json[0];

  const patched = await call('PATCH', `/api/routes/${route.id}`, { body: { departure: '06:10', stops: [{ name: 'New Stand', time: '06:10' }, { name: 'Mid', time: '07:00' }] } });
  assert.equal(patched.status, 200);
  assert.equal(patched.json.departure, '06:10');
  assert.equal(patched.json.stops.length, 2);
  assert.equal(patched.json.number, 'R6', 'untouched fields stay as they were');

  const put = await call('PUT', `/api/routes/${route.id}`, { body: { ...newRoute(), arrival: '08:30' } });
  assert.equal(put.status, 200);
  assert.equal(put.json.arrival, '08:30');

  const invalid = await call('PATCH', `/api/routes/${route.id}`, { body: { arrival: '05:00' } });
  assert.equal(invalid.status, 400);
});

test('admin: delete a route', async () => {
  const route = (await call('GET', '/api/routes?q=R6', { auth: false })).json[0];
  assert.equal((await call('DELETE', `/api/routes/${route.id}`)).status, 204);
  assert.equal((await call('GET', `/api/routes/${route.id}`, { auth: false })).status, 404);
  assert.equal((await call('DELETE', `/api/routes/${route.id}`)).status, 404);
});

test('route changes are saved to disk', async () => {
  await call('POST', '/api/routes', { body: { ...newRoute(), number: 'R8' } });
  const saved = JSON.parse(fs.readFileSync(path.join(tmp, 'routes.json'), 'utf8'));
  assert.ok(saved.some((r) => r.number === 'R8'));
});

test('students can submit queries and admin can manage them', async () => {
  const sent = await call('POST', '/api/queries', { auth: false, body: { name: 'Asha', email: 'asha@example.com', routeNumber: 'R1', message: 'Can the bus wait 5 minutes at Market Junction?' } });
  assert.equal(sent.status, 201);

  const bad = await call('POST', '/api/queries', { auth: false, body: { name: '', message: 'x' } });
  assert.equal(bad.status, 400);

  const list = await call('GET', '/api/queries');
  assert.equal(list.status, 200);
  assert.equal(list.json.length, 1);
  assert.equal(list.json[0].status, 'open');
  assert.equal(list.json[0].name, 'Asha');

  const id = list.json[0].id;
  const resolved = await call('PATCH', `/api/queries/${id}`, { body: { status: 'resolved' } });
  assert.equal(resolved.json.status, 'resolved');
  assert.equal((await call('PATCH', `/api/queries/${id}`, { body: { status: 'weird' } })).status, 400);
  assert.equal((await call('DELETE', `/api/queries/${id}`)).status, 204);
  assert.equal((await call('GET', '/api/queries')).json.length, 0);
});

test('serves the student and admin pages with security headers', async () => {
  const home = await call('GET', '/');
  assert.equal(home.status, 200);
  assert.match(home.text, /Campus Bus Schedule/);
  assert.match(home.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(home.headers.get('x-content-type-options'), 'nosniff');

  const admin = await call('GET', '/admin');
  assert.equal(admin.status, 200);
  assert.match(admin.text, /Admin login/);

  assert.equal((await call('GET', '/js/student.js')).status, 200);
  assert.equal((await call('GET', '/css/styles.css')).status, 200);
});

test('does not serve files outside the public folder', async () => {
  for (const url of ['/../package.json', '/..%2fpackage.json', '/%2e%2e/server.js', '/data/routes.json']) {
    const r = await call('GET', url);
    assert.equal(r.status, 404, url);
  }
});

test('a new custom data location is seeded from the bundled routes', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bus-seed-'));
  const custom = path.join(dir, 'nested', 'routes.json');
  const other = createServer({ routesFile: custom, queriesFile: path.join(dir, 'q.json'), adminPassword: PASSWORD });
  await new Promise((resolve) => other.listen(0, '127.0.0.1', resolve));
  try {
    const res = await fetch(`http://127.0.0.1:${other.address().port}/api/routes`);
    assert.ok((await res.json()).length >= 5);
    assert.ok(fs.existsSync(custom));
  } finally {
    await new Promise((resolve) => other.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('favicon is served', async () => {
  assert.equal((await call('GET', '/favicon.svg')).status, 200);
});

test('unknown API paths return JSON 404 and bad JSON returns 400', async () => {
  const missing = await call('GET', '/api/nope');
  assert.equal(missing.status, 404);
  assert.ok(missing.json.error);

  const res = await fetch(`${base}/api/admin/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{not json' });
  assert.equal(res.status, 400);
});
