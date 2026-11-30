import { el, api, ApiError, fmtTime, fmtDays, statusChip, showError, showBuildInfo, DAY_ORDER, STATUS_LABELS } from './common.js';

const $ = (id) => document.getElementById(id);
const loginView = $('login-view');
const dashView = $('dash-view');
const logoutBtn = $('logout');
const routesBody = $('routes-body');
const routesMsg = $('routes-msg');
const queriesList = $('queries-list');
const dialog = $('route-dialog');

let token = null;
try {
  token = sessionStorage.getItem('adminToken');
} catch {
  /* storage unavailable: the admin simply logs in again on reload */
}

function setToken(value) {
  token = value;
  try {
    if (value) sessionStorage.setItem('adminToken', value);
    else sessionStorage.removeItem('adminToken');
  } catch {
    /* ignore */
  }
}

/** Call the API as admin; a 401 sends the person back to the login form. */
async function adminApi(path, options = {}) {
  try {
    return await api(path, { ...options, token });
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      setToken(null);
      showView();
    }
    throw err;
  }
}

function flash(message, kind = 'success') {
  routesMsg.className = `notice ${kind}`;
  routesMsg.textContent = message;
  routesMsg.hidden = false;
}

function showView() {
  const loggedIn = Boolean(token);
  loginView.hidden = loggedIn;
  dashView.hidden = !loggedIn;
  logoutBtn.hidden = !loggedIn;
  if (loggedIn) {
    loadRoutes();
    loadQueries();
  }
}

// ---- login / logout ------------------------------------------------------
$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errBox = $('login-error');
  errBox.hidden = true;
  try {
    const { token: t } = await api('/api/admin/login', { method: 'POST', body: { password: $('password').value } });
    setToken(t);
    $('password').value = '';
    showView();
  } catch (err) {
    showError(errBox, err);
  }
});
logoutBtn.addEventListener('click', () => {
  setToken(null);
  showView();
});

// ---- tabs ----------------------------------------------------------------
function selectTab(name) {
  for (const key of ['routes', 'queries']) {
    $(`tab-${key}`).setAttribute('aria-selected', String(key === name));
    $(`pane-${key}`).hidden = key !== name;
  }
}
$('tab-routes').addEventListener('click', () => selectTab('routes'));
$('tab-queries').addEventListener('click', () => selectTab('queries'));

// ---- routes table --------------------------------------------------------
async function loadRoutes() {
  try {
    const routes = await adminApi('/api/routes');
    routesBody.replaceChildren(
      ...routes.map((r) =>
        el(
          'tr',
          {},
          el('td', {}, el('strong', {}, r.number)),
          el('td', {}, `${r.origin} → ${r.destination}`),
          el('td', {}, `${fmtTime(r.departure)} → ${fmtTime(r.arrival)}`, el('br'), el('span', { class: 'muted' }, fmtDays(r.days))),
          el('td', {}, r.stops.map((s) => el('div', {}, `${s.name} (${fmtTime(s.time)})`))),
          el('td', {}, statusChip(r.status)),
          el(
            'td',
            {},
            el(
              'div',
              { class: 'actions' },
              el('button', { class: 'btn small', type: 'button', onclick: () => openForm(r) }, 'Edit'),
              el('button', { class: 'btn small danger', type: 'button', onclick: () => removeRoute(r) }, 'Delete'),
            ),
          ),
        ),
      ),
    );
    if (!routes.length) routesBody.append(el('tr', {}, el('td', { colspan: 6, class: 'muted' }, 'No routes yet. Use "Add route" to create one.')));
  } catch (err) {
    if (err.status !== 401) flash(`Could not load routes: ${err.message}`, 'error');
  }
}

async function removeRoute(route) {
  if (!window.confirm(`Delete route ${route.number} (${route.origin} → ${route.destination})? This cannot be undone.`)) return;
  try {
    await adminApi(`/api/routes/${route.id}`, { method: 'DELETE' });
    flash(`Route ${route.number} deleted.`);
    loadRoutes();
  } catch (err) {
    if (err.status !== 401) flash(err.message, 'error');
  }
}

// ---- add / edit form -----------------------------------------------------
function field(label, input, cls = '') {
  const id = input.id;
  return el('div', { class: `field ${cls}`.trim() }, el('label', { htmlFor: id }, label), input);
}

function stopRow(stop = { name: '', time: '' }) {
  const row = el('div', { class: 'stop-row' });
  row.append(
    el('input', { 'aria-label': 'Boarding point name', placeholder: 'Boarding point name', value: stop.name, maxlength: 60, name: 'stop-name' }),
    el('input', { 'aria-label': 'Boarding time', type: 'time', value: stop.time, name: 'stop-time' }),
    el('button', { class: 'btn small danger', type: 'button', onclick: () => row.remove(), 'aria-label': 'Remove boarding point' }, 'Remove'),
  );
  return row;
}

function openForm(route) {
  const editing = Boolean(route);
  const r = route || { days: DAY_ORDER.slice(0, 6), status: 'available', bus: { type: 'Non-AC' }, stops: [{ name: '', time: '' }], destination: 'Campus' };
  const bus = r.bus || {};

  const f = {
    number: el('input', { id: 'f-number', required: true, maxlength: 10, value: r.number || '' }),
    status: el('select', { id: 'f-status' }, Object.entries(STATUS_LABELS).map(([v, l]) => el('option', { value: v, selected: v === r.status }, l))),
    origin: el('input', { id: 'f-origin', required: true, maxlength: 60, value: r.origin || '' }),
    destination: el('input', { id: 'f-destination', required: true, maxlength: 60, value: r.destination || '' }),
    departure: el('input', { id: 'f-departure', type: 'time', required: true, value: r.departure || '' }),
    arrival: el('input', { id: 'f-arrival', type: 'time', required: true, value: r.arrival || '' }),
    returnDeparture: el('input', { id: 'f-return', type: 'time', value: r.returnDeparture || '' }),
    note: el('input', { id: 'f-note', maxlength: 200, value: r.note || '', placeholder: 'e.g. Running late due to road work' }),
    registration: el('input', { id: 'f-reg', maxlength: 20, value: bus.registration || '' }),
    busType: el('select', { id: 'f-type' }, ['Non-AC', 'AC'].map((t) => el('option', { value: t, selected: t === (bus.type || 'Non-AC') }, t))),
    capacity: el('input', { id: 'f-capacity', type: 'number', min: 1, max: 120, value: bus.capacity ?? '' }),
    driver: el('input', { id: 'f-driver', maxlength: 60, value: bus.driver || '' }),
  };
  const dayBoxes = DAY_ORDER.map((d) => el('input', { type: 'checkbox', value: d, checked: (r.days || []).includes(d) }));
  const stopsBox = el('div', {}, (r.stops && r.stops.length ? r.stops : [undefined]).map((s) => stopRow(s)));
  const errBox = el('div', { class: 'notice error', hidden: true, role: 'alert' });
  const form = el('form', { novalidate: true });

  form.append(
    el('div', { class: 'form-grid' },
      field('Route number', f.number),
      field('Availability', f.status),
      field('Origin', f.origin),
      field('Destination', f.destination),
      field('Departure time', f.departure),
      field('Arrival time at campus', f.arrival),
      field('Return departure from campus (optional)', f.returnDeparture),
      field('Status note (optional)', f.note, 'full'),
    ),
    el('fieldset', {}, el('legend', {}, 'Runs on'), el('div', { class: 'days' }, DAY_ORDER.map((d, i) => el('label', {}, dayBoxes[i], d)))),
    el('fieldset', {},
      el('legend', {}, 'Boarding points (in order of stops)'),
      stopsBox,
      el('button', { class: 'btn small', type: 'button', onclick: () => stopsBox.append(stopRow()) }, 'Add boarding point'),
    ),
    el('fieldset', {},
      el('legend', {}, 'Bus information'),
      el('div', { class: 'form-grid' }, field('Registration number', f.registration), field('Bus type', f.busType), field('Seats', f.capacity), field('Driver', f.driver)),
    ),
    errBox,
    el('div', { class: 'dialog-actions' },
      el('button', { class: 'btn', type: 'button', onclick: () => dialog.close() }, 'Cancel'),
      el('button', { class: 'btn primary', type: 'submit' }, editing ? 'Save changes' : 'Add route'),
    ),
  );

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errBox.hidden = true;
    const names = [...stopsBox.querySelectorAll('input[name="stop-name"]')];
    const times = [...stopsBox.querySelectorAll('input[name="stop-time"]')];
    const payload = {
      number: f.number.value,
      origin: f.origin.value,
      destination: f.destination.value,
      departure: f.departure.value,
      arrival: f.arrival.value,
      returnDeparture: f.returnDeparture.value,
      status: f.status.value,
      note: f.note.value,
      days: dayBoxes.filter((b) => b.checked).map((b) => b.value),
      bus: { registration: f.registration.value, type: f.busType.value, capacity: f.capacity.value, driver: f.driver.value },
      stops: names.map((n, i) => ({ name: n.value, time: times[i].value })),
    };
    try {
      await adminApi(editing ? `/api/routes/${r.id}` : '/api/routes', { method: editing ? 'PUT' : 'POST', body: payload });
      dialog.close();
      flash(editing ? `Route ${payload.number} updated.` : `Route ${payload.number} added.`);
      loadRoutes();
    } catch (err) {
      if (err.status !== 401) showError(errBox, err);
    }
  });

  dialog.replaceChildren(
    el('div', { class: 'dialog-head' }, el('h2', { id: 'route-dialog-title' }, editing ? `Edit route ${r.number}` : 'Add a bus route')),
    form,
  );
  dialog.showModal();
}
$('add-route').addEventListener('click', () => openForm(null));

// ---- student queries -----------------------------------------------------
async function loadQueries() {
  try {
    const list = await adminApi('/api/queries');
    const open = list.filter((q) => q.status === 'open').length;
    $('open-count').textContent = open ? `(${open} open)` : '';
    queriesList.replaceChildren(
      ...(list.length
        ? list.map(queryCard)
        : [el('p', { class: 'muted' }, 'No student queries yet.')]),
    );
  } catch (err) {
    if (err.status !== 401) queriesList.replaceChildren(el('p', { class: 'notice error' }, `Could not load queries: ${err.message}`));
  }
}

function queryCard(q) {
  const toggle = q.status === 'open' ? 'resolved' : 'open';
  return el('article', { class: 'query-card' },
    el('div', { class: 'card-top' },
      el('strong', {}, q.name, q.routeNumber ? ` · Route ${q.routeNumber}` : ''),
      el('span', { class: `chip ${q.status === 'open' ? 'chip-delayed' : 'chip-available'}` }, q.status === 'open' ? 'Open' : 'Resolved'),
    ),
    el('p', { class: 'muted' }, `${new Date(q.createdAt).toLocaleString()}${q.email ? ` · ${q.email}` : ''}`),
    el('p', {}, q.message),
    el('div', { class: 'actions' },
      el('button', {
        class: 'btn small', type: 'button',
        onclick: async () => {
          try { await adminApi(`/api/queries/${q.id}`, { method: 'PATCH', body: { status: toggle } }); loadQueries(); } catch { /* shown on reload */ }
        },
      }, toggle === 'resolved' ? 'Mark resolved' : 'Reopen'),
      el('button', {
        class: 'btn small danger', type: 'button',
        onclick: async () => {
          if (!window.confirm('Delete this query?')) return;
          try { await adminApi(`/api/queries/${q.id}`, { method: 'DELETE' }); loadQueries(); } catch { /* shown on reload */ }
        },
      }, 'Delete'),
    ),
  );
}

showView();
showBuildInfo($('build-info'));
