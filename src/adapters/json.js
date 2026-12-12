import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

export class JsonAdapter {
  constructor(options = {}) {
    this.path = resolve(options.path ?? './database/jetavie.json');
    this.store = Object.create(null);
    this.connected = false;
    this.writeQueue = Promise.resolve();
  }

  async connect() {
    await mkdir(dirname(this.path), { recursive: true });
    try {
      const raw = await readFile(this.path, 'utf8');
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('JSON database root must be an object.');
      }
      this.store = Object.assign(Object.create(null), parsed);
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error(`Unable to read JSON database: ${error.message}`, { cause: error });
      await this.persist();
    }
    this.connected = true;
    return this;
  }

  assertConnected() {
    if (!this.connected) throw new Error('Database is not connected. Call connect() first.');
  }

  async persist() {
    const temporary = `${this.path}.tmp`;
    const payload = JSON.stringify(this.store, null, 2);
    this.writeQueue = this.writeQueue.then(async () => {
      await writeFile(temporary, payload, 'utf8');
      await rename(temporary, this.path);
    });
    return this.writeQueue;
  }

  async get(key) {
    this.assertConnected();
    if (!Object.hasOwn(this.store, key)) return null;
    const row = this.store[key];
    if (row.expiresAt && row.expiresAt <= Date.now()) {
      delete this.store[key];
      await this.persist();
      return null;
    }
    return structuredClone(row.value);
  }

  async set(key, value, options = {}) {
    this.assertConnected();
    Object.defineProperty(this.store, key, {
      value: { value: structuredClone(value), expiresAt: options.ttl ? Date.now() + options.ttl : null },
      enumerable: true, configurable: true, writable: true
    });
    await this.persist();
    return value;
  }

  async has(key) {
    this.assertConnected();
    if (!Object.hasOwn(this.store, key)) return false;
    const row = this.store[key];
    if (row.expiresAt && row.expiresAt <= Date.now()) {
      delete this.store[key];
      await this.persist();
      return false;
    }
    return true;
  }

  async delete(key) {
    this.assertConnected();
    const existed = Object.hasOwn(this.store, key);
    delete this.store[key];
    if (existed) await this.persist();
    return existed;
  }

  async all(prefix = '') {
    this.assertConnected();
    const result = {};
    let changed = false;
    for (const [key, row] of Object.entries(this.store)) {
      if (prefix && !key.startsWith(prefix)) continue;
      if (row.expiresAt && row.expiresAt <= Date.now()) {
        delete this.store[key];
        changed = true;
      } else {
        Object.defineProperty(result, key, {
          value: structuredClone(row.value), enumerable: true, configurable: true, writable: true
        });
      }
    }
    if (changed) await this.persist();
    return result;
  }

  async clear(prefix = '') {
    this.assertConnected();
    for (const key of Object.keys(this.store)) {
      if (!prefix || key.startsWith(prefix)) delete this.store[key];
    }
    await this.persist();
  }

  async close() {
    if (this.connected) await this.persist();
    this.connected = false;
  }
}
