'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { JsonStore } = require('./lib/store');
const { validateRoute, validateQuery } = require('./lib/validate');
const pkg = require('./package.json');

const ROOT = __dirname;
const MAX_BODY_BYTES = 100 * 1024;
const TOKEN_TTL_MS = 8 * 60 * 60 * 1000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

function makeLimiter(max, windowMs) {
  const hits = new Map();
  return (key) => {
    const now = Date.now();
    if (hits.size > 5000) {
      for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
    }
    let entry = hits.get(key);
    if (!entry || entry.reset <= now) {
      entry = { count: 0, reset: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    return entry.count <= max;
  };
}

function clientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded) return forwarded.split(',')[0].trim();
  return req.socket.remoteAddress || 'unknown';
}

function sameString(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function sendJson(res, status, body) {
  if (status === 204) {
    res.writeHead(204, { 'Cache-Control': 'no-store' });
    return res.end();
  }
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new HttpError(413, 'Request body too large.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (size === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new HttpError(400, 'Request body is not valid JSON.'));
      }
    });
    req.on('error', reject);
  });
}

function createServer(options = {}) {
  const env = process.env;
  let adminPassword = options.adminPassword ?? env.ADMIN_PASSWORD;
  if (!adminPassword) {
    if (env.NODE_ENV === 'production') {
      throw new Error('ADMIN_PASSWORD must be set when NODE_ENV=production.');
    }
    adminPassword = 'admin123';
    console.warn('ADMIN_PASSWORD not set: using the development password "admin123".');
  }
  const secret = options.secret || env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
  const publicDir = path.resolve(options.publicDir || path.join(ROOT, 'public'));
  const bundledRoutes = path.join(ROOT, 'data', 'routes.json');
  const routesFile = options.routesFile || env.ROUTES_FILE || bundledRoutes;
  if (!fs.existsSync(routesFile) && fs.existsSync(bundledRoutes)) {
    // First run with a custom (e.g. persistent-disk) location: start from the bundled routes.
    try {
      fs.mkdirSync(path.dirname(routesFile), { recursive: true });
      fs.copyFileSync(bundledRoutes, routesFile);
    } catch (err) {
      console.warn(`Could not seed ${routesFile}: ${err.message}`);
    }
  }
  const routes = new JsonStore(routesFile);
  const queries = new JsonStore(options.queriesFile || env.QUERIES_FILE || path.join(ROOT, 'data', 'queries.json'));
  const commit = env.RENDER_GIT_COMMIT || env.GIT_COMMIT || env.VERCEL_GIT_COMMIT_SHA || 'dev';

  const loginLimiter = makeLimiter(10, 15 * 60 * 1000);
  const queryLimiter = makeLimiter(10, 10 * 60 * 1000);

  // ---- auth -------------------------------------------------------------
  const sign = (payload) => crypto.createHmac('sha256', secret).update(payload).digest('base64url');

  function issueToken() {
    const payload = Buffer.from(JSON.stringify({ exp: Date.now() + TOKEN_TTL_MS })).toString('base64url');
    return `${payload}.${sign(payload)}`;
  }

  function tokenIsValid(token) {
    const [payload, signature] = String(token).split('.');
    if (!payload || !signature) return false;
    const expected = Buffer.from(sign(payload));
    const given = Buffer.from(signature);
    if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return false;
    try {
      return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')).exp > Date.now();
    } catch {
      return false;
    }
  }

  function requireAdmin(req) {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token || !tokenIsValid(token)) throw new HttpError(401, 'Admin login required.');
  }

  // ---- helpers ----------------------------------------------------------
  const byNumber = (a, b) => a.number.localeCompare(b.number, undefined, { numeric: true, sensitivity: 'base' });

  function matchesSearch(route, q) {
    const needle = q.toLowerCase();
    const haystack = [route.number, route.name, route.bus?.registration || '', ...route.stops.map((s) => s.name)];
    return haystack.some((v) => v.toLowerCase().includes(needle));
  }

  function checkNumberFree(number, exceptId) {
    const clash = routes.all().find((r) => r.id !== exceptId && r.number.toLowerCase() === number.toLowerCase());
    if (clash) throw new HttpError(409, `Route number ${number} already exists.`);
  }

  function parseRoute(body) {
    const { errors, value } = validateRoute(body);
    if (errors.length) throw new HttpError(400, 'Please fix the highlighted problems.', errors);
    return value;
  }

  const newId = () => crypto.randomBytes(6).toString('hex');

  // ---- API --------------------------------------------------------------
  async function handleApi(req, res, url) {
    const { pathname } = url;
    const method = req.method;
    const allow = (...methods) => {
      if (!methods.includes(method)) throw new HttpError(405, 'Method not allowed.');
    };
    let m;

    if (pathname === '/api/health') {
      allow('GET');
      return sendJson(res, 200, { status: 'ok', version: pkg.version, commit, routes: routes.all().length });
    }

    if (pathname === '/api/admin/login') {
      allow('POST');
      if (!loginLimiter(clientIp(req))) throw new HttpError(429, 'Too many login attempts. Try again later.');
      const body = await readJson(req);
      if (!sameString(body.password ?? '', adminPassword)) throw new HttpError(401, 'Incorrect password.');
      return sendJson(res, 200, { token: issueToken(), expiresInMs: TOKEN_TTL_MS });
    }

    if (pathname === '/api/routes') {
      allow('GET', 'POST');
      if (method === 'GET') {
        const q = (url.searchParams.get('q') || '').trim();
        const status = url.searchParams.get('status') || '';
        let list = routes.all();
        if (q) list = list.filter((r) => matchesSearch(r, q));
        if (status) list = list.filter((r) => r.status === status);
        return sendJson(res, 200, list.sort(byNumber));
      }
      requireAdmin(req);
      const value = parseRoute(await readJson(req));
      checkNumberFree(value.number);
      const created = routes.insert({ id: newId(), ...value, updatedAt: new Date().toISOString() });
      return sendJson(res, 201, created);
    }

    if ((m = pathname.match(/^\/api\/routes\/([\w-]+)$/))) {
      allow('GET', 'PUT', 'PATCH', 'DELETE');
      const id = m[1];
      const existing = routes.get(id);
      if (method === 'GET') {
        if (!existing) throw new HttpError(404, 'Route not found.');
        return sendJson(res, 200, existing);
      }
      requireAdmin(req);
      if (!existing) throw new HttpError(404, 'Route not found.');
      if (method === 'DELETE') {
        routes.remove(id);
        return sendJson(res, 204);
      }
      const body = await readJson(req);
      const input =
        method === 'PATCH'
          ? { ...existing, ...body, bus: { ...existing.bus, ...(body && typeof body.bus === 'object' ? body.bus : {}) } }
          : body;
      const value = parseRoute(input);
      checkNumberFree(value.number, id);
      const updated = routes.replace(id, { id, ...value, updatedAt: new Date().toISOString() });
      return sendJson(res, 200, updated);
    }

    if (pathname === '/api/queries') {
      allow('GET', 'POST');
      if (method === 'GET') {
        requireAdmin(req);
        const list = queries.all().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        return sendJson(res, 200, list);
      }
      if (!queryLimiter(clientIp(req))) throw new HttpError(429, 'Too many queries submitted. Please try again later.');
      const { errors, value } = validateQuery(await readJson(req));
      if (errors.length) throw new HttpError(400, 'Please fix the highlighted problems.', errors);
      const created = queries.insert({ id: newId(), ...value, status: 'open', createdAt: new Date().toISOString() });
      return sendJson(res, 201, { id: created.id, message: 'Thanks! Your query has been received.' });
    }

    if ((m = pathname.match(/^\/api\/queries\/([\w-]+)$/))) {
      allow('PATCH', 'DELETE');
      requireAdmin(req);
      const id = m[1];
      const existing = queries.get(id);
      if (!existing) throw new HttpError(404, 'Query not found.');
      if (method === 'DELETE') {
        queries.remove(id);
        return sendJson(res, 204);
      }
      const body = await readJson(req);
      if (!['open', 'resolved'].includes(body.status)) throw new HttpError(400, 'Status must be "open" or "resolved".');
      return sendJson(res, 200, queries.replace(id, { ...existing, status: body.status }));
    }

    throw new HttpError(404, 'Not found.');
  }

  // ---- static files -----------------------------------------------------
  function serveStatic(req, res, pathname) {
    let rel;
    try {
      rel = decodeURIComponent(pathname);
    } catch {
      throw new HttpError(400, 'Bad request.');
    }
    if (rel === '/') rel = '/index.html';
    if (rel === '/admin') rel = '/admin.html';
    const file = path.resolve(path.join(publicDir, path.normalize(rel)));
    if (file !== publicDir && !file.startsWith(publicDir + path.sep)) throw new HttpError(404, 'Not found.');

    let stat;
    try {
      stat = fs.statSync(file);
    } catch {
      throw new HttpError(404, 'Not found.');
    }
    if (!stat.isFile()) throw new HttpError(404, 'Not found.');

    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': 'no-cache',
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file)
      .on('error', () => res.destroy())
      .pipe(res);
  }

  // ---- server -----------------------------------------------------------
  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    try {
      let url;
      try {
        url = new URL(req.url, 'http://localhost');
      } catch {
        throw new HttpError(400, 'Bad request.');
      }
      if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed.');
      return serveStatic(req, res, url.pathname);
    } catch (err) {
      if (err instanceof HttpError) {
        const wantsJson = (req.url || '').startsWith('/api/');
        if (wantsJson) return sendJson(res, err.status, { error: err.message, details: err.details });
        res.writeHead(err.status, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end(err.status === 404 ? 'Page not found' : err.message);
      }
      console.error(err);
      return sendJson(res, 500, { error: 'Internal server error.' });
    }
  });

  return server;
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const server = createServer();
  server.listen(port, '0.0.0.0', () => console.log(`Campus Bus Schedule running on http://localhost:${port}`));
  const shutdown = () => server.close(() => process.exit(0));
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

module.exports = { createServer };
