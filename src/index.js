import { SQLiteAdapter } from './adapters/sqlite.js';
import { JsonAdapter } from './adapters/json.js';
import { MemoryAdapter } from './adapters/memory.js';

export class JetavieDB {
  constructor(options = {}) {
    const adapter = options.adapter ?? 'sqlite';
    if (typeof adapter === 'object' && adapter) {
      this.adapter = adapter;
    } else if (adapter === 'sqlite') {
      this.adapter = new SQLiteAdapter(options);
    } else if (adapter === 'json') {
      this.adapter = new JsonAdapter(options);
    } else if (adapter === 'memory') {
      this.adapter = new MemoryAdapter();
    } else {
      throw new TypeError(`Unknown database adapter: ${adapter}`);
    }
    this.connected = false;
  }

  async connect() {
    if (!this.connected) {
      await this.adapter.connect();
      this.connected = true;
    }
    return this;
  }

  assertConnected() {
    if (!this.connected) throw new Error('Database is not connected. Call await db.connect() first.');
  }

  validateKey(key) {
    if (typeof key !== 'string' || !key.trim()) throw new TypeError('Key must be a non-empty string.');
    return key;
  }

  async get(key) {
    this.assertConnected();
    return this.adapter.get(this.validateKey(key));
  }

  async set(key, value, options = {}) {
    this.assertConnected();
    this.validateKey(key);
    if (value === undefined) throw new TypeError('Cannot store undefined. Use null instead.');
    return this.adapter.set(key, value, options);
  }

  async has(key) {
    this.assertConnected();
    return this.adapter.has(this.validateKey(key));
  }

  async delete(key) {
    this.assertConnected();
    return this.adapter.delete(this.validateKey(key));
  }

  async update(key, patch) {
    this.assertConnected();
    this.validateKey(key);
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      throw new TypeError('update() expects a plain object patch.');
    }
    const current = await this.get(key);
    const next = { ...(current && typeof current === 'object' && !Array.isArray(current) ? current : {}), ...patch };
    await this.set(key, next);
    return next;
  }

  async increment(key, amount = 1) {
    this.assertConnected();
    if (!Number.isFinite(amount)) throw new TypeError('Increment amount must be a finite number.');
    const current = await this.get(key);
    if (current !== null && typeof current !== 'number') throw new TypeError('Stored value is not a number.');
    const next = (current ?? 0) + amount;
    await this.set(key, next);
    return next;
  }

  async decrement(key, amount = 1) {
    if (!Number.isFinite(amount)) throw new TypeError('Decrement amount must be a finite number.');
    return this.increment(key, -amount);
  }

  async all(prefix = '') {
    this.assertConnected();
    if (typeof prefix !== 'string') throw new TypeError('Prefix must be a string.');
    return this.adapter.all(prefix);
  }

  async clear(prefix = '') {
    this.assertConnected();
    if (typeof prefix !== 'string') throw new TypeError('Prefix must be a string.');
    return this.adapter.clear(prefix);
  }

  collection(name) {
    if (typeof name !== 'string' || !name.trim()) throw new TypeError('Collection name must be a non-empty string.');
    const prefix = `${name}:`;
    return {
      get: key => this.get(prefix + key),
      set: (key, value, options) => this.set(prefix + key, value, options),
      has: key => this.has(prefix + key),
      delete: key => this.delete(prefix + key),
      update: (key, patch) => this.update(prefix + key, patch),
      all: () => this.all(prefix),
      clear: () => this.clear(prefix)
    };
  }

  async close() {
    if (this.connected) {
      await this.adapter.close();
      this.connected = false;
    }
  }
}

export { SQLiteAdapter, JsonAdapter, MemoryAdapter };
export default JetavieDB;
