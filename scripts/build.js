'use strict';

// "Build" step for this zero-dependency app. It fails the pipeline if:
//   1. any JavaScript file has a syntax error, or
//   2. data/routes.json contains a route that breaks the validation rules
//      (so a bad route pushed to GitHub is caught by CI instead of reaching the live site).

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { validateRoute } = require('../lib/validate');

const ROOT = path.join(__dirname, '..');
const problems = [];

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.git', 'data'].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

// 1. syntax check
const files = walk(ROOT);
for (const file of files) {
  // Browser scripts under public/ are ES modules; everything else is CommonJS.
  const isBrowserModule = file.startsWith(path.join(ROOT, 'public') + path.sep);
  const result = isBrowserModule
    ? spawnSync(process.execPath, ['--input-type=module', '--check'], { input: fs.readFileSync(file) })
    : spawnSync(process.execPath, ['--check', file]);
  if (result.status !== 0) problems.push(`Syntax error in ${path.relative(ROOT, file)}:\n${result.stderr}`);
}

// 2. data check
const dataFile = process.env.ROUTES_FILE || path.join(ROOT, 'data', 'routes.json');
let routes = [];
try {
  routes = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
  if (!Array.isArray(routes)) throw new Error('must contain a JSON array');
} catch (err) {
  problems.push(`Cannot read ${path.relative(ROOT, dataFile)}: ${err.message}`);
}
const numbers = new Set();
const ids = new Set();
for (const route of routes) {
  const { errors } = validateRoute(route);
  const label = route && route.number ? `Route ${route.number}` : 'A route';
  for (const e of errors) problems.push(`${label}: ${e}`);
  if (!route.id) problems.push(`${label}: missing id.`);
  if (ids.has(route.id)) problems.push(`${label}: duplicate id ${route.id}.`);
  const key = String(route.number).toLowerCase();
  if (numbers.has(key)) problems.push(`${label}: duplicate route number.`);
  ids.add(route.id);
  numbers.add(key);
}

if (problems.length) {
  console.error('Build failed:\n- ' + problems.join('\n- '));
  process.exit(1);
}
console.log(`Build OK: ${files.length} JavaScript files checked, ${routes.length} routes validated.`);
