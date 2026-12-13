import { NotConnectedError } from '../errors.js';

export class MemoryAdapter {
  constructor() {
    this.store = new Map();
    this.connected = false;
  }

  async connect() { this.connected = true; return this; }
  assertConnected() {
    if (!this.connected) throw new NotConnectedError();
  }

  readRow(key) {
    const row = this.store.get(key);
    if (!row) return null;
    if (row.expiresAt && row.expiresAt <= Date.now()) {
      this.store.delete(key);
      return null;
    }
    return row;
  }

  async get(key) {
    this.assertConnected();
    const row = this.readRow(key);
    return row ? structuredClone(row.value) : null;
  }

  async set(key, value, options = {}) {
    return (await this.batch([{ type: 'set', key, value, options }]))[0];
  }

  async has(key) { this.assertConnected(); return this.readRow(key) !== null; }

  async delete(key) {
    return (await this.batch([{ type: 'delete', key }]))[0];
  }

  async increment(key, amount = 1) {
    return (await this.batch([{ type: 'increment', key, amount }]))[0];
  }

  async update(key, patch) {
    return (await this.batch([{ type: 'update', key, patch }]))[0];
  }

  async batch(operations) {
    this.assertConnected();
    // Keep rollback state only for keys touched by this batch. Cloning the
    // entire Map made a one-key write O(database size) in both time and memory.
    const snapshot = new Map();
    for (const operation of operations) {
      const { key } = operation;
      if (snapshot.has(key)) continue;
      snapshot.set(key, this.store.has(key)
        ? { exists: true, row: structuredClone(this.store.get(key)) }
        : { exists: false });
    }
    const results = [];
    try {
      for (const operation of operations) {
        const current = this.readRow(operation.key);
        if (operation.type === 'set') {
          this.store.set(operation.key, {
            value: structuredClone(operation.value),
            expiresAt: operation.options?.ttl ? Math.ceil(Date.now() + operation.options.ttl) : null
          });
          results.push(operation.value);
        } else if (operation.type === 'delete') {
          results.push(this.store.delete(operation.key));
        } else if (operation.type === 'increment') {
          if (current && typeof current.value !== 'number') throw new TypeError('Stored value is not a number.');
          const next = (current?.value ?? 0) + operation.amount;
          if (!Number.isFinite(next)) throw new RangeError('Numeric result must be finite.');
          this.store.set(operation.key, { value: next, expiresAt: current?.expiresAt ?? null });
          results.push(next);
        } else if (operation.type === 'update') {
          const base = current?.value && typeof current.value === 'object' && !Array.isArray(current.value) ? current.value : {};
          const next = { ...base, ...operation.patch };
          this.store.set(operation.key, { value: structuredClone(next), expiresAt: current?.expiresAt ?? null });
          results.push(next);
        }
      }
      return results;
    } catch (error) {
      for (const [key, previous] of snapshot) {
        if (previous.exists) this.store.set(key, previous.row);
        else this.store.delete(key);
      }
      throw error;
    }
  }

  async all(prefix = '') {
    this.assertConnected();
    const result = {};
    for (const [key] of this.store) {
      if (prefix && !key.startsWith(prefix)) continue;
      const row = this.readRow(key);
      if (row) Object.defineProperty(result, key, {
        value: structuredClone(row.value), enumerable: true, configurable: true, writable: true
      });
    }
    return result;
  }

  async clear(prefix = '') {
    this.assertConnected();
    for (const key of this.store.keys()) if (!prefix || key.startsWith(prefix)) this.store.delete(key);
  }

  async replaceAll(data) {
    this.assertConnected();
    const nextStore = new Map();
    let retained = 0;
    for (const key in data) {
      if (!Object.hasOwn(data, key)) continue;
      nextStore.set(key, { value: structuredClone(data[key]), expiresAt: null });
      if (this.store.has(key)) retained++;
    }
    const deleted = Math.max(0, this.store.size - retained);
    this.store = nextStore;
    return deleted;
  }

  async close() { this.connected = false; }
}
