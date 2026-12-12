export class MemoryAdapter {
  constructor() {
    this.store = new Map();
    this.connected = false;
  }

  async connect() {
    this.connected = true;
    return this;
  }

  assertConnected() {
    if (!this.connected) throw new Error('Database is not connected. Call connect() first.');
  }

  async get(key) {
    this.assertConnected();
    const row = this.store.get(key);
    if (!row) return null;
    if (row.expiresAt && row.expiresAt <= Date.now()) {
      this.store.delete(key);
      return null;
    }
    return structuredClone(row.value);
  }

  async set(key, value, options = {}) {
    this.assertConnected();
    const expiresAt = options.ttl ? Date.now() + options.ttl : null;
    this.store.set(key, { value: structuredClone(value), expiresAt });
    return value;
  }

  async has(key) {
    this.assertConnected();
    const row = this.store.get(key);
    if (!row) return false;
    if (row.expiresAt && row.expiresAt <= Date.now()) {
      this.store.delete(key);
      return false;
    }
    return true;
  }

  async delete(key) {
    this.assertConnected();
    return this.store.delete(key);
  }

  async all(prefix = '') {
    this.assertConnected();
    const result = {};
    for (const [key, row] of this.store) {
      if (prefix && !key.startsWith(prefix)) continue;
      if (row.expiresAt && row.expiresAt <= Date.now()) {
        this.store.delete(key);
        continue;
      }
      Object.defineProperty(result, key, {
        value: structuredClone(row.value), enumerable: true, configurable: true, writable: true
      });
    }
    return result;
  }

  async clear(prefix = '') {
    this.assertConnected();
    for (const key of this.store.keys()) {
      if (!prefix || key.startsWith(prefix)) this.store.delete(key);
    }
  }

  async close() {
    this.connected = false;
  }
}
