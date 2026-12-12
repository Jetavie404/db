import Database from 'better-sqlite3';
import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { CorruptDatabaseError, NotConnectedError, ReadOnlyError } from '../errors.js';

export class SQLiteAdapter {
  constructor(options = {}) {
    const timeout = options.timeout ?? 5000;
    if (!Number.isSafeInteger(timeout) || timeout < 0) {
      throw new RangeError('SQLite timeout must be a non-negative safe integer in milliseconds.');
    }
    this.path = options.path === ':memory:' ? ':memory:' : resolve(options.path ?? './database/jetavie.db');
    this.options = options;
    this.db = null;
  }

  async connect() {
    if (this.db) return this;
    if (this.path !== ':memory:') await mkdir(dirname(this.path), { recursive: true });
    const connection = new Database(this.path, {
      timeout: this.options.timeout ?? 5000,
      readonly: this.options.readonly ?? false,
      fileMustExist: this.options.fileMustExist ?? false
    });
    this.db = connection;
    try {
      if (!this.options.readonly) {
        connection.pragma('journal_mode = WAL');
        connection.pragma('foreign_keys = ON');
        connection.exec(`
          CREATE TABLE IF NOT EXISTS jetavie_kv (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL,
            expires_at INTEGER,
            updated_at INTEGER NOT NULL
          );
          CREATE INDEX IF NOT EXISTS jetavie_kv_expires_at ON jetavie_kv(expires_at);
        `);
      }
      return this;
    } catch (error) {
      try { connection.close(); } catch { /* Keep the original initialization error. */ }
      this.db = null;
      throw error;
    }
  }

  assertConnected() {
    if (!this.db) throw new NotConnectedError();
  }

  parseValue(raw, key) {
    try {
      return JSON.parse(raw);
    } catch (cause) {
      throw new CorruptDatabaseError(`Stored SQLite value for key "${key}" is not valid JSON.`, { cause });
    }
  }

  validateExpiresAt(expiresAt, key) {
    if (expiresAt !== null && (!Number.isSafeInteger(expiresAt) || expiresAt <= 0)) {
      throw new CorruptDatabaseError(`Stored SQLite expiry metadata for key "${key}" is invalid.`);
    }
  }

  readRow(key) {
    const row = this.db.prepare('SELECT value, expires_at FROM jetavie_kv WHERE key = ?').get(key);
    if (!row) return null;
    this.validateExpiresAt(row.expires_at, key);
    if (row.expires_at !== null && row.expires_at <= Date.now()) return null;
    return { value: this.parseValue(row.value, key), expiresAt: row.expires_at };
  }

  writeRow(key, value, expiresAt = null) {
    this.db.prepare(`
      INSERT INTO jetavie_kv (key, value, expires_at, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value=excluded.value, expires_at=excluded.expires_at, updated_at=excluded.updated_at
    `).run(key, JSON.stringify(value), expiresAt, Date.now());
  }

  async get(key) {
    this.assertConnected();
    const row = this.readRow(key);
    if (!row) {
      if (!this.options.readonly) this.db.prepare('DELETE FROM jetavie_kv WHERE key = ? AND expires_at IS NOT NULL AND expires_at <= ?').run(key, Date.now());
      return null;
    }
    return row.value;
  }

  async set(key, value, options = {}) {
    return (await this.batch([{ type: 'set', key, value, options }]))[0];
  }

  async has(key) {
    this.assertConnected();
    return Boolean(this.readRow(key));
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
    if (this.options.readonly) throw new ReadOnlyError();
    const execute = this.db.transaction(items => items.map(operation => {
      const current = this.readRow(operation.key);
      if (operation.type === 'set') {
        this.writeRow(operation.key, operation.value, operation.options?.ttl ? Math.ceil(Date.now() + operation.options.ttl) : null);
        return operation.value;
      }
      if (operation.type === 'delete') {
        this.db.prepare('DELETE FROM jetavie_kv WHERE key = ?').run(operation.key);
        return current !== null;
      }
      if (operation.type === 'increment') {
        if (current && typeof current.value !== 'number') throw new TypeError('Stored value is not a number.');
        const next = (current?.value ?? 0) + operation.amount;
        if (!Number.isFinite(next)) throw new RangeError('Numeric result must be finite.');
        this.writeRow(operation.key, next, current?.expiresAt ?? null);
        return next;
      }
      if (operation.type === 'update') {
        const base = current?.value && typeof current.value === 'object' && !Array.isArray(current.value) ? current.value : {};
        const next = { ...base, ...operation.patch };
        this.writeRow(operation.key, next, current?.expiresAt ?? null);
        return next;
      }
    }));
    return execute.immediate(operations);
  }

  async all(prefix = '') {
    this.assertConnected();
    const rows = prefix
      ? this.db.prepare('SELECT key, value, expires_at FROM jetavie_kv WHERE substr(key, 1, length(?)) = ?').all(prefix, prefix)
      : this.db.prepare('SELECT key, value, expires_at FROM jetavie_kv').all();
    const result = {};
    const expired = [];
    for (const row of rows) {
      this.validateExpiresAt(row.expires_at, row.key);
      if (row.expires_at !== null && row.expires_at <= Date.now()) expired.push(row.key);
      else Object.defineProperty(result, row.key, {
        value: this.parseValue(row.value, row.key), enumerable: true, configurable: true, writable: true
      });
    }
    if (expired.length && !this.options.readonly) {
      const remove = this.db.prepare('DELETE FROM jetavie_kv WHERE key = ?');
      this.db.transaction(keys => keys.forEach(key => remove.run(key)))(expired);
    }
    return result;
  }

  async clear(prefix = '') {
    this.assertConnected();
    if (this.options.readonly) throw new ReadOnlyError();
    if (!prefix) this.db.prepare('DELETE FROM jetavie_kv').run();
    else this.db.prepare('DELETE FROM jetavie_kv WHERE substr(key, 1, length(?)) = ?').run(prefix, prefix);
  }

  async backup(destination, options = {}) {
    this.assertConnected();
    if (typeof destination !== 'string' || !destination.trim()) {
      throw new TypeError('Backup destination must be a non-empty file path.');
    }
    if (!options || typeof options !== 'object' || Array.isArray(options) ||
        (Object.getPrototypeOf(options) !== Object.prototype && Object.getPrototypeOf(options) !== null)) {
      throw new TypeError('Backup options must be a plain object.');
    }
    const target = resolve(destination);
    if (this.path !== ':memory:' && target === this.path) {
      throw new TypeError('Backup destination must not be the source database file.');
    }
    await mkdir(dirname(target), { recursive: true });
    return this.db.backup(target, options);
  }

  async close() {
    if (this.db) { this.db.close(); this.db = null; }
  }
}
