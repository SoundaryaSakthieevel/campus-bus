// Shared helpers for the student and admin pages. No framework, no inline HTML:
// everything is built with DOM APIs so user-supplied text can never become markup.

export const DAY_ORDER = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const PROPERTY_ATTRS = new Set(['value', 'checked', 'disabled', 'selected', 'textContent', 'htmlFor']);

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, val] of Object.entries(props || {})) {
    if (val === undefined || val === null || val === false) continue;
    if (key === 'class') node.className = val;
    else if (key.startsWith('on') && typeof val === 'function') node.addEventListener(key.slice(2).toLowerCase(), val);
    else if (PROPERTY_ATTRS.has(key)) node[key] = val;
    else node.setAttribute(key, val === true ? '' : String(val));
  }
  for (const child of children.flat()) {
    if (child === undefined || child === null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

/** "06:45" -> "6:45 AM" */
export function fmtTime(hhmm) {
  if (!hhmm) return '-';
  const [h, m] = hhmm.split(':').map(Number);
  const suffix = h >= 12 ? 'PM' : 'AM';
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${suffix}`;
}

/** ["Mon","Tue","Wed","Thu","Fri","Sat"] -> "Mon-Sat" */
export function fmtDays(days) {
  if (!days || !days.length) return '-';
  if (days.length === 7) return 'Every day';
  const idx = days.map((d) => DAY_ORDER.indexOf(d));
  const contiguous = idx.every((v, i) => i === 0 || v === idx[i - 1] + 1);
  return contiguous && days.length > 2 ? `${days[0]}-${days[days.length - 1]}` : days.join(', ');
}

export const STATUS_LABELS = { available: 'Available', delayed: 'Delayed', unavailable: 'Not running' };

export function statusChip(status) {
  return el('span', { class: `chip chip-${status}` }, STATUS_LABELS[status] || status);
}

export class ApiError extends Error {
  constructor(message, status, details) {
    super(message);
    this.status = status;
    this.details = details || [];
  }
}

export async function api(path, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  let res;
  try {
    res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError('Cannot reach the server. Check your connection and try again.', 0);
  }
  if (res.status === 204) return null;
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* non-JSON response */
  }
  if (!res.ok) throw new ApiError((data && data.error) || `Request failed (${res.status})`, res.status, data && data.details);
  return data;
}

/** Render an error (with optional per-field details) into a container. */
export function showError(container, err) {
  const items = err.details && err.details.length ? el('ul', {}, err.details.map((d) => el('li', {}, d))) : null;
  container.replaceChildren(el('strong', {}, err.message), items);
  container.hidden = false;
}

export async function showBuildInfo(target) {
  try {
    const info = await api('/api/health');
    target.textContent = `v${info.version}${info.commit && info.commit !== 'dev' ? ` · ${info.commit.slice(0, 7)}` : ''}`;
  } catch {
    /* footer info is optional */
  }
}
