import { el, api, fmtTime, fmtDays, statusChip, showError, showBuildInfo } from './common.js';

const grid = document.getElementById('routes');
const count = document.getElementById('result-count');
const qInput = document.getElementById('q');
const statusSelect = document.getElementById('status');
const dialog = document.getElementById('detail');
const routeSelect = document.getElementById('qf-route');

let searchTimer;
let requestId = 0;

function routeCard(route) {
  const stopCount = route.stops.length;
  return el(
    'article',
    { class: 'card' },
    el('div', { class: 'card-top' }, el('span', { class: 'badge' }, route.number), statusChip(route.status)),
    el('h2', {}, `${route.origin} → ${route.destination}`),
    el(
      'dl',
      { class: 'times' },
      el('div', {}, el('dt', {}, 'Departs'), el('dd', {}, fmtTime(route.departure))),
      el('div', {}, el('dt', {}, 'Arrives'), el('dd', {}, fmtTime(route.arrival))),
    ),
    el('p', { class: 'muted' }, `${stopCount} boarding point${stopCount === 1 ? '' : 's'} · ${fmtDays(route.days)}`),
    route.note ? el('p', { class: 'muted' }, route.note) : null,
    el('button', { class: 'btn', type: 'button', onclick: () => openDetail(route) }, `View details for ${route.number}`),
  );
}

function openDetail(route) {
  const bus = route.bus || {};
  const info = [
    ['Bus registration', bus.registration],
    ['Bus type', bus.type],
    ['Seats', bus.capacity],
    ['Driver', bus.driver],
    ['Runs on', fmtDays(route.days)],
    ['Return from campus', route.returnDeparture ? fmtTime(route.returnDeparture) : null],
  ].filter(([, v]) => v !== null && v !== undefined && v !== '');

  dialog.replaceChildren(
    el(
      'div',
      { class: 'dialog-head' },
      el('div', {}, el('h2', { id: 'detail-title' }, `${route.number}: ${route.origin} → ${route.destination}`), statusChip(route.status)),
      el('button', { class: 'btn small', type: 'button', onclick: () => dialog.close(), 'aria-label': 'Close details' }, 'Close'),
    ),
    route.note ? el('p', { class: 'notice warn' }, route.note) : null,
    el(
      'dl',
      { class: 'times' },
      el('div', {}, el('dt', {}, 'Departs'), el('dd', {}, fmtTime(route.departure))),
      el('div', {}, el('dt', {}, 'Arrives at campus'), el('dd', {}, fmtTime(route.arrival))),
    ),
    el('h3', {}, 'Boarding points'),
    el(
      'ol',
      { class: 'stops' },
      route.stops.map((s) => el('li', {}, el('span', {}, s.name), el('span', { class: 'time' }, fmtTime(s.time)))),
    ),
    el('h3', {}, 'Bus information'),
    el('dl', { class: 'info' }, info.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)])),
  );
  dialog.showModal();
}

async function loadRoutes() {
  const id = ++requestId;
  const params = new URLSearchParams();
  if (qInput.value.trim()) params.set('q', qInput.value.trim());
  if (statusSelect.value) params.set('status', statusSelect.value);
  try {
    const routes = await api(`/api/routes${params.size ? `?${params}` : ''}`);
    if (id !== requestId) return; // a newer search is already running
    grid.replaceChildren(...routes.map(routeCard));
    count.textContent = routes.length
      ? `${routes.length} route${routes.length === 1 ? '' : 's'} found`
      : 'No routes match your search. Try a different route number.';
    return routes;
  } catch (err) {
    if (id !== requestId) return;
    grid.replaceChildren();
    count.textContent = `Could not load routes: ${err.message}`;
  }
}

async function fillRouteOptions() {
  try {
    const routes = await api('/api/routes');
    routeSelect.append(...routes.map((r) => el('option', { value: r.number }, `${r.number}: ${r.origin} → ${r.destination}`)));
  } catch {
    /* the select still works with "General question" */
  }
}

document.getElementById('search-form').addEventListener('submit', (e) => {
  e.preventDefault();
  loadRoutes();
});
qInput.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(loadRoutes, 200);
});
statusSelect.addEventListener('change', loadRoutes);
dialog.addEventListener('click', (e) => {
  if (e.target === dialog) dialog.close(); // click on the backdrop
});

const form = document.getElementById('query-form');
const feedback = document.getElementById('query-feedback');
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const submit = form.querySelector('button[type="submit"]');
  submit.disabled = true;
  feedback.hidden = true;
  const data = Object.fromEntries(new FormData(form));
  try {
    const result = await api('/api/queries', { method: 'POST', body: data });
    feedback.className = 'notice success';
    feedback.textContent = result.message;
    feedback.hidden = false;
    form.reset();
  } catch (err) {
    feedback.className = 'notice error';
    showError(feedback, err);
  } finally {
    submit.disabled = false;
  }
});

loadRoutes();
fillRouteOptions();
showBuildInfo(document.getElementById('build-info'));
