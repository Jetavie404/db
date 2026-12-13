import { AsyncLocalStorage } from 'node:async_hooks';
import { SQLiteAdapter } from './adapters/sqlite.js';
import { JsonAdapter } from './adapters/json.js';
import { MemoryAdapter } from './adapters/memory.js';
import { assertJsonValue, validatePlainObject, validateSetOptions } from './utils.js';
import { NotConnectedError, UnsupportedOperationError } from './errors.js';

export class JetavieDB {
  constructor(options = {}) {
    validatePlainObject(options, 'Database options');
    const adapter = options.adapter ?? 'sqlite';
    if ((options.readonly || options.fileMustExist) && adapter !== 'sqlite') {
      throw new TypeError('readonly and fileMustExist options are only supported by the SQLite adapter.');
    }
    if (typeof adapter === 'object' && adapter) {
      const requiredMethods = ['connect', 'get', 'set', 'has', 'delete', 'all', 'clear', 'close'];
      const missingMethods = requiredMethods.filter(method => typeof adapter[method] !== 'function');
      if (missingMethods.length) {
        throw new TypeError(`Custom adapter is missing required methods: ${missingMethods.join(', ')}.`);
      }
      this.adapter = adapter;
    } else if (adapter === 'sqlite') this.adapter = new SQLiteAdapter(options);
    else if (adapter === 'json') this.adapter = new JsonAdapter(options);
    else if (adapter === 'memory') this.adapter = new MemoryAdapter();
    else throw new TypeError(`Unknown database adapter: ${adapter}`);
    this.connected = false;
    this.connectPromise = null;
    this.closePromise = null;
    this.closing = false;
    this.activeOperations = 0;
    this.operationsDrained = null;
    this.operationContext = new AsyncLocalStorage();
  }

  async connect() {
    const lease = this.operationContext.getStore();
    if (this.closePromise && lease?.database === this && lease.active) {
      throw new Error('Cannot reconnect the database from inside an active operation during shutdown.');
    }
    // A connect requested during shutdown must wait until the adapter is fully closed.
    if (this.closePromise) await this.closePromise;
    if (this.connected) return this;
    if (this.connectPromise) return this.connectPromise;

    this.connectPromise = (async () => {
      try {
        await this.adapter.connect();
        this.connected = true;
        return this;
      } catch (error) {
        // A partially initialized adapter must not be left open after a failed connect.
        await Promise.resolve().then(() => this.adapter.close()).catch(() => {});
        this.connected = false;
        throw error;
      } finally {
        this.connectPromise = null;
      }
    })();
    return this.connectPromise;
  }

  assertConnected() {
    const lease = this.operationContext.getStore();
    const ownsActiveLease = lease?.database === this && lease.active;
    if (!this.connected || (this.closing && !ownsActiveLease)) throw new NotConnectedError();
  }

  runOperation(operation) {
    // Nested public calls share the parent operation's lease (e.g. export -> all).
    const parentLease = this.operationContext.getStore();
    if (parentLease?.database === this && parentLease.active) return operation();
    this.assertConnected();
    this.activeOperations++;
    const lease = { database: this, active: true };
    return this.operationContext.run(lease, async () => {
      try {
        return await operation();
      } finally {
        lease.active = false;
        this.activeOperations--;
        if (this.activeOperations === 0 && this.operationsDrained) {
          this.operationsDrained();
          this.operationsDrained = null;
        }
      }
    });
  }

  async waitForOperations() {
    if (this.activeOperations === 0) return;
    await new Promise(resolve => { this.operationsDrained = resolve; });
  }

  validateKey(key) {
    if (typeof key !== 'string' || !key.trim()) throw new TypeError('Key must be a non-empty string.');
    return key;
  }

  async get(key) { this.assertConnected(); return this.adapter.get(this.validateKey(key)); }

  async set(key, value, options = {}) {
    this.assertConnected();
    this.validateKey(key);
    assertJsonValue(value);
    validateSetOptions(options);
    return this.adapter.set(key, value, options);
  }

  async has(key) { this.assertConnected(); return this.adapter.has(this.validateKey(key)); }
  async delete(key) { this.assertConnected(); return this.adapter.delete(this.validateKey(key)); }

  async update(key, patch) {
    this.assertConnected();
    this.validateKey(key);
    validatePlainObject(patch, 'update() patch');
    assertJsonValue(patch);
    if (typeof this.adapter.update === 'function') return this.adapter.update(key, patch);
    const current = await this.get(key);
    const next = { ...(current && typeof current === 'object' && !Array.isArray(current) ? current : {}), ...patch };
    return this.set(key, next);
  }

  async increment(key, amount = 1) {
    this.assertConnected();
    this.validateKey(key);
    if (!Number.isFinite(amount)) throw new TypeError('Increment amount must be a finite number.');
    if (typeof this.adapter.increment === 'function') return this.adapter.increment(key, amount);
    const current = await this.get(key);
    if (current !== null && typeof current !== 'number') throw new TypeError('Stored value is not a number.');
    const next = (current ?? 0) + amount;
    if (!Number.isFinite(next)) throw new RangeError('Numeric result must be finite.');
    await this.set(key, next);
    return next;
  }

  async decrement(key, amount = 1) {
    if (!Number.isFinite(amount) || amount < 0) throw new TypeError('Decrement amount must be a finite non-negative number.');
    return this.increment(key, -amount);
  }

  validateOperations(operations) {
    if (!Array.isArray(operations) || operations.length === 0) {
      throw new TypeError('Batch must be a non-empty array of operations.');
    }
    // Validate the complete array and its entries before map() reads any
    // index. This rejects sparse arrays, accessors, symbols, and extra props.
    assertJsonValue(operations, 'Batch operations');
    return operations.map((operation, index) => {
      validatePlainObject(operation, `Operation at index ${index}`);
      const type = operation.type;
      const key = this.validateKey(operation.key);
      if (type === 'set') {
        assertJsonValue(operation.value);
        validateSetOptions(operation.options);
        return { type, key, value: operation.value, options: operation.options ?? {} };
      }
      if (type === 'delete') return { type, key };
      if (type === 'increment' || type === 'decrement') {
        const amount = operation.amount ?? 1;
        if (!Number.isFinite(amount) || (type === 'decrement' && amount < 0)) {
          throw new TypeError(`${type} amount must be a finite ${type === 'decrement' ? 'non-negative ' : ''}number.`);
        }
        return { type: 'increment', key, amount: type === 'decrement' ? -amount : amount };
      }
      if (type === 'update') {
        validatePlainObject(operation.patch, 'Batch update patch');
        assertJsonValue(operation.patch);
        return { type, key, patch: operation.patch };
      }
      throw new TypeError(`Unsupported batch operation type at index ${index}: ${String(type)}`);
    });
  }

  async batch(operations) {
    this.assertConnected();
    const validated = this.validateOperations(operations);
    if (typeof this.adapter.batch !== 'function') {
      throw new UnsupportedOperationError('atomic batch operations');
    }
    return this.adapter.batch(validated);
  }

  async transaction(operations) {
    return this.batch(operations);
  }

  async backup(destination, options = {}) {
    this.assertConnected();
    validatePlainObject(options, 'Backup options');
    if (typeof this.adapter.backup !== 'function') {
      throw new UnsupportedOperationError('backup for this adapter');
    }
    return this.adapter.backup(destination, options);
  }

  async export() {
    this.assertConnected();
    return {
      format: '@jetavie/db',
      version: 1,
      exportedAt: new Date().toISOString(),
      data: await this.all()
    };
  }

  async import(snapshot, options = {}) {
    this.assertConnected();
    validatePlainObject(snapshot, 'Import snapshot');
    validatePlainObject(options, 'Import options');
    if (snapshot.format !== '@jetavie/db' || snapshot.version !== 1) {
      throw new TypeError('Unsupported database snapshot format or version.');
    }
    validatePlainObject(snapshot.data, 'Snapshot data');
    // Validate descriptors before Object.entries() so import never executes
    // getters or silently drops unsupported snapshot properties.
    assertJsonValue(snapshot.data, 'Snapshot data');
    const mode = options.mode ?? 'merge';
    if (mode !== 'merge' && mode !== 'replace') {
      throw new TypeError('Import mode must be "merge" or "replace".');
    }
    let imported = 0;
    for (const key in snapshot.data) {
      if (!Object.hasOwn(snapshot.data, key)) continue;
      this.validateKey(key);
      assertJsonValue(snapshot.data[key]);
      imported++;
    }

    if (mode === 'replace' && typeof this.adapter.replaceAll === 'function') {
      const deleted = await this.adapter.replaceAll(snapshot.data);
      return { imported, deleted };
    }

    const entries = Object.entries(snapshot.data);
    const existing = mode === 'replace' ? Object.keys(await this.all()) : [];
    const operations = [
      ...existing.filter(key => !Object.hasOwn(snapshot.data, key)).map(key => ({ type: 'delete', key })),
      ...entries.map(([key, value]) => ({ type: 'set', key, value }))
    ];
    if (operations.length) await this.batch(operations);
    return { imported, deleted: existing.filter(key => !Object.hasOwn(snapshot.data, key)).length };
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
    const keyOf = key => prefix + this.validateKey(key);
    const mapOperations = operations => this.validateOperations(operations)
      .map(operation => ({ ...operation, key: keyOf(operation.key) }));
    return {
      get: key => this.get(keyOf(key)),
      set: (key, value, options) => this.set(keyOf(key), value, options),
      has: key => this.has(keyOf(key)),
      delete: key => this.delete(keyOf(key)),
      update: (key, patch) => this.update(keyOf(key), patch),
      increment: (key, amount) => this.increment(keyOf(key), amount),
      decrement: (key, amount) => this.decrement(keyOf(key), amount),
      batch: async operations => this.batch(mapOperations(operations)),
      transaction: async operations => this.transaction(mapOperations(operations)),
      all: async () => Object.fromEntries(
        Object.entries(await this.all(prefix)).map(([key, value]) => [key.slice(prefix.length), value])
      ),
      clear: () => this.clear(prefix)
    };
  }

  async close() {
    const lease = this.operationContext.getStore();
    if (lease?.database === this && lease.active) {
      throw new Error('Cannot close the database from inside an active database operation.');
    }
    if (this.closePromise) return this.closePromise;
    this.closing = true;
    this.closePromise = (async () => {
      try {
        if (this.connectPromise) {
          try { await this.connectPromise; } catch { /* Preserve the failed connect result for its caller. */ }
        }
        await this.waitForOperations();
        if (this.connected) {
          await this.adapter.close();
          this.connected = false;
        }
      } finally {
        this.closing = false;
      }
    })();
    try {
      await this.closePromise;
    } finally {
      this.closePromise = null;
    }
  }
}

// Lease every public data operation so close() cannot tear down an adapter mid-flight.
for (const method of [
  'get', 'set', 'has', 'delete', 'update', 'increment', 'decrement',
  'batch', 'transaction', 'backup', 'export', 'import', 'all', 'clear'
]) {
  const implementation = JetavieDB.prototype[method];
  Object.defineProperty(JetavieDB.prototype, method, {
    configurable: true,
    writable: true,
    value: async function (...args) {
      return this.runOperation(() => implementation.apply(this, args));
    }
  });
}

export { SQLiteAdapter, JsonAdapter, MemoryAdapter };
export { JetavieError, NotConnectedError, ReadOnlyError, UnsupportedOperationError, CorruptDatabaseError } from './errors.js';
export default JetavieDB;
