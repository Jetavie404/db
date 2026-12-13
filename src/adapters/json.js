import { mkdir, open, readFile, realpath, rename, rm, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { CorruptDatabaseError, NotConnectedError } from '../errors.js';
import { assertJsonValue, validatePlainObject } from '../utils.js';

export class JsonAdapter {
  constructor(options = {}) {
    validatePlainObject(options, 'JSON options');
    this.path = resolve(options.path ?? './database/jetavie.json');
    this.store = Object.create(null);
    this.connected = false;
    this.writeQueue = Promise.resolve();
  }

  async connect() {
    if (this.connected) return this;
    await mkdir(dirname(this.path), { recursive: true });
    try {
      const parsed = JSON.parse(await readFile(this.path, 'utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) ||
          (Object.getPrototypeOf(parsed) !== Object.prototype && Object.getPrototypeOf(parsed) !== null)) {
        throw new CorruptDatabaseError('JSON database root must be a plain object.');
      }
      for (const [key, row] of Object.entries(parsed)) {
        if (!key.trim() || !row || typeof row !== 'object' || Array.isArray(row) ||
            !Object.hasOwn(row, 'value') ||
            (row.expiresAt !== null && row.expiresAt !== undefined &&
              (!Number.isSafeInteger(row.expiresAt) || row.expiresAt <= 0))) {
          throw new CorruptDatabaseError(`Invalid JSON database record for key "${key}".`);
        }
        try {
          assertJsonValue(row.value, `$.data[${JSON.stringify(key)}]`);
        } catch (cause) {
          throw new CorruptDatabaseError(`Invalid stored value for key "${key}".`, { cause });
        }
      }
      this.store = Object.assign(Object.create(null), parsed);
    } catch (error) {
      if (error.code !== 'ENOENT') {
        if (error instanceof CorruptDatabaseError) throw error;
        if (error instanceof SyntaxError) throw new CorruptDatabaseError('JSON database contains invalid JSON.', { cause: error });
        throw new Error(`Unable to read JSON database: ${error.message}`, { cause: error });
      }
      await this.persist();
    }
    this.connected = true;
    return this;
  }

  assertConnected() {
    if (!this.connected) throw new NotConnectedError();
  }

  async persist() {
    const temporary = `${this.path}.${process.pid}.${randomUUID()}.tmp`;
    const payload = JSON.stringify(this.store, null, 2);
    let handle;
    try {
      handle = await open(temporary, 'wx', 0o600);
      await handle.writeFile(payload, 'utf8');
      await handle.sync();
      await handle.close();
      handle = null;
      await rename(temporary, this.path);

      // Persist the directory entry where the platform supports directory
      // handles. Some platforms/filesystems reject directory fsync; that is
      // a portability limitation, not a failed data write after rename.
      let directoryHandle;
      try {
        directoryHandle = await open(dirname(this.path), 'r');
        await directoryHandle.sync();
      } catch (error) {
        if (!['EINVAL', 'ENOTSUP', 'EISDIR', 'EPERM', 'EACCES'].includes(error.code)) {
          // Rename has already committed the new file. Do not report the
          // operation as rolled back when the data file is already replaced.
        }
      } finally {
        if (directoryHandle) await directoryHandle.close().catch(() => {});
      }
    } finally {
      if (handle) await handle.close().catch(() => {});
      await rm(temporary, { force: true }).catch(() => {});
    }
  }

  readRow(key) {
    if (!Object.hasOwn(this.store, key)) return null;
    const row = this.store[key];
    if (row.expiresAt && row.expiresAt <= Date.now()) {
      delete this.store[key];
      return null;
    }
    return row;
  }

  async get(key) {
    this.assertConnected();
    await this.writeQueue;
    const existed = Object.hasOwn(this.store, key);
    const row = this.readRow(key);
    if (!row && existed) await this.batch([{ type: 'delete', key }]);
    return row ? structuredClone(row.value) : null;
  }

  async set(key, value, options = {}) {
    return (await this.batch([{ type: 'set', key, value, options }]))[0];
  }

  async has(key) {
    this.assertConnected();
    await this.writeQueue;
    const existed = Object.hasOwn(this.store, key);
    const present = this.readRow(key) !== null;
    if (!present && existed) await this.batch([{ type: 'delete', key }]);
    return present;
  }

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
    const execute = async () => {
      // Snapshot only touched keys to keep small writes independent of the
      // total database size in both CPU and peak memory.
      const snapshot = new Map();
      for (const operation of operations) {
        const { key } = operation;
        if (snapshot.has(key)) continue;
        snapshot.set(key, Object.hasOwn(this.store, key)
          ? { exists: true, row: structuredClone(this.store[key]) }
          : { exists: false });
      }
      const results = [];
      try {
        for (const operation of operations) {
          const current = this.readRow(operation.key);
          if (operation.type === 'set') {
            Object.defineProperty(this.store, operation.key, {
              value: { value: structuredClone(operation.value), expiresAt: operation.options?.ttl ? Math.ceil(Date.now() + operation.options.ttl) : null },
              enumerable: true, configurable: true, writable: true
            });
            results.push(operation.value);
          } else if (operation.type === 'delete') {
            const existed = Object.hasOwn(this.store, operation.key);
            delete this.store[operation.key];
            results.push(existed);
          } else if (operation.type === 'increment') {
            if (current && typeof current.value !== 'number') throw new TypeError('Stored value is not a number.');
            const next = (current?.value ?? 0) + operation.amount;
            if (!Number.isFinite(next)) throw new RangeError('Numeric result must be finite.');
            Object.defineProperty(this.store, operation.key, {
              value: { value: next, expiresAt: current?.expiresAt ?? null },
              enumerable: true, configurable: true, writable: true
            });
            results.push(next);
          } else if (operation.type === 'update') {
            const base = current?.value && typeof current.value === 'object' && !Array.isArray(current.value) ? current.value : {};
            const next = { ...base, ...operation.patch };
            Object.defineProperty(this.store, operation.key, {
              value: { value: structuredClone(next), expiresAt: current?.expiresAt ?? null },
              enumerable: true, configurable: true, writable: true
            });
            results.push(next);
          }
        }
        await this.persist();
        return results;
      } catch (error) {
        for (const [key, previous] of snapshot) {
          if (previous.exists) {
            Object.defineProperty(this.store, key, {
              value: previous.row, enumerable: true, configurable: true, writable: true
            });
          } else {
            delete this.store[key];
          }
        }
        throw error;
      }
    };
    const pending = this.writeQueue.then(execute);
    this.writeQueue = pending.catch(() => {});
    return pending;
  }

  async all(prefix = '') {
    this.assertConnected();
    await this.writeQueue;
    const result = {};
    const expiredKeys = [];
    for (const key of Object.keys(this.store)) {
      if (prefix && !key.startsWith(prefix)) continue;
      const row = this.readRow(key);
      if (!row) { expiredKeys.push(key); continue; }
      Object.defineProperty(result, key, {
        value: structuredClone(row.value), enumerable: true, configurable: true, writable: true
      });
    }
    if (expiredKeys.length) await this.batch(expiredKeys.map(key => ({ type: 'delete', key })));
    return result;
  }

  async clear(prefix = '') {
    this.assertConnected();
    const execute = async () => {
      const previousStore = this.store;
      const nextStore = Object.create(null);
      let removed = false;

      // Build a shallow replacement instead of allocating a key list,
      // operation list, and deep rollback snapshot for every removed row.
      // Stored values are immutable from outside the adapter, so retaining
      // references to untouched rows is safe.
      for (const key in previousStore) {
        if (!Object.hasOwn(previousStore, key)) continue;
        if (!prefix || key.startsWith(prefix)) {
          removed = true;
        } else {
          Object.defineProperty(nextStore, key, {
            value: previousStore[key],
            enumerable: true,
            configurable: true,
            writable: true
          });
        }
      }

      if (!removed) return;
      this.store = nextStore;
      try {
        await this.persist();
      } catch (error) {
        this.store = previousStore;
        throw error;
      }
    };

    const pending = this.writeQueue.then(execute);
    this.writeQueue = pending.catch(() => {});
    return pending;
  }

  async backup(destination, options = {}) {
    this.assertConnected();
    validatePlainObject(options, 'Backup options');
    if (Object.keys(options).length) {
      throw new TypeError('JSON backup does not accept adapter-specific options.');
    }
    if (typeof destination !== 'string' || !destination.trim()) {
      throw new TypeError('Backup destination must be a non-empty file path.');
    }

    await this.writeQueue;
    const target = resolve(destination);
    await mkdir(dirname(target), { recursive: true });

    const [sourceRealPath, sourceStat] = await Promise.all([
      realpath(this.path),
      stat(this.path)
    ]);
    let targetRealPath;
    let targetStat = null;
    try {
      [targetRealPath, targetStat] = await Promise.all([realpath(target), stat(target)]);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      targetRealPath = resolve(await realpath(dirname(target)), target.split(/[\\/]/).pop());
    }
    if (targetRealPath === sourceRealPath ||
        (targetStat && sourceStat.dev === targetStat.dev && sourceStat.ino === targetStat.ino)) {
      throw new TypeError('Backup destination must not be the source JSON database file or an alias of it.');
    }

    const temporary = `${target}.${process.pid}.${randomUUID()}.tmp`;
    let handle;
    try {
      const payload = await readFile(this.path);
      handle = await open(temporary, 'wx', 0o600);
      await handle.writeFile(payload);
      await handle.sync();
      await handle.close();
      handle = null;
      await rename(temporary, target);
      return { bytes: payload.byteLength };
    } finally {
      if (handle) await handle.close().catch(() => {});
      await rm(temporary, { force: true }).catch(() => {});
    }
  }

  async replaceAll(data) {
    this.assertConnected();
    const execute = async () => {
      const previousStore = this.store;
      const nextStore = Object.create(null);
      for (const key in data) {
        if (!Object.hasOwn(data, key)) continue;
        Object.defineProperty(nextStore, key, {
          value: { value: structuredClone(data[key]), expiresAt: null },
          enumerable: true, configurable: true, writable: true
        });
      }
      let previousCount = 0;
      for (const key in previousStore) if (Object.hasOwn(previousStore, key)) previousCount++;
      let retained = 0;
      for (const key in nextStore) {
        if (Object.hasOwn(previousStore, key)) retained++;
      }
      this.store = nextStore;
      try {
        await this.persist();
      } catch (error) {
        this.store = previousStore;
        throw error;
      }
      return Math.max(0, previousCount - retained);
    };
    const pending = this.writeQueue.then(execute);
    this.writeQueue = pending.catch(() => {});
    return pending;
  }

  async close() {
    if (this.connected) await this.writeQueue;
    this.connected = false;
  }
}
