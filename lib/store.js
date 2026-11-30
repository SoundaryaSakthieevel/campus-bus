'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * A tiny JSON-file backed collection. All data is cached in memory and written
 * through to disk atomically (temp file + rename). If the disk is read-only
 * (some hosts), it keeps working in memory and warns once.
 */
class JsonStore {
  constructor(file) {
    this.file = file;
    this.warned = false;
    this.items = this._load();
  }

  _load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (!Array.isArray(parsed)) throw new Error(`${this.file} must contain a JSON array`);
      return parsed;
    } catch (err) {
      if (err.code === 'ENOENT') return [];
      throw err;
    }
  }

  _save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.items, null, 2) + '\n');
      fs.renameSync(tmp, this.file);
    } catch (err) {
      if (!this.warned) {
        console.warn(`Could not write ${this.file} (${err.message}). Changes are kept in memory only.`);
        this.warned = true;
      }
    }
  }

  all() {
    return structuredClone(this.items);
  }

  get(id) {
    const item = this.items.find((x) => x.id === id);
    return item ? structuredClone(item) : undefined;
  }

  insert(item) {
    this.items.push(structuredClone(item));
    this._save();
    return structuredClone(item);
  }

  replace(id, item) {
    const index = this.items.findIndex((x) => x.id === id);
    if (index === -1) return undefined;
    this.items[index] = structuredClone(item);
    this._save();
    return structuredClone(item);
  }

  remove(id) {
    const index = this.items.findIndex((x) => x.id === id);
    if (index === -1) return false;
    this.items.splice(index, 1);
    this._save();
    return true;
  }
}

module.exports = { JsonStore };
