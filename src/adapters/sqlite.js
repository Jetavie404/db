import Database from 'better-sqlite3';
import { mkdir, realpath, rename, rm, stat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { basename, dirname, resolve } from 'node:path';
import { CorruptDatabaseError, NotConnectedError, ReadOnlyError } from '../errors.js';
import { validatePlainObject } from '../utils.js';

export class SQLiteAdapter {
  constructor(options = {}) {
    validatePlainObject(options, 'SQLite options');
    const timeout = options.timeout ?? 5000;
    if (!Number.isSafeInteger(timeout) || timeout < 0) {
      throw new RangeError('SQLite timeout must be a non-negative safe integer in milliseconds.');
    }
    this.path = options.path === ':memory:' ? ':memory:' : resolve(options.path ?? './database/jetavie.db');
    // Keep a validated snapshot so caller mutations cannot change connection behavior later.
    this.options = Object.freeze({ ...options });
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
      // Reuse hot-path statements instead of preparing SQL for every key
      // operation. The cache is bounded and lives exactly as long as this
      // SQLite connection.
      this.statements = {
        get: connection.prepare('SELECT value, expires_at FROM jetavie_kv WHERE key = ?'),
        delete: connection.prepare('DELETE FROM jetavie_kv WHERE key = ?'),
        deleteExpired: connection.prepare("DELETE FROM jetavie_kv WHERE key = ? AND typeof(expires_at) = 'integer' AND expires_at > 0 AND expires_at <= ?"),
        upsert: connection.prepare(`
          INSERT INTO jetavie_kv (key, value, expires_at, updated_at) VALUES (?, ?, ?, ?)
          ON CONFLICT(key) DO UPDATE SET value=excluded.value, expires_at=excluded.expires_at, updated_at=excluded.updated_at
        `),
        purgeExpiredAll: connection.prepare("DELETE FROM jetavie_kv WHERE typeof(expires_at) = 'integer' AND expires_at > 0 AND expires_at <= ?"),
        purgeExpiredPrefix: connection.prepare("DELETE FROM jetavie_kv WHERE substr(key, 1, length(?)) = ? AND typeof(expires_at) = 'integer' AND expires_at > 0 AND expires_at <= ?"),
        all: connection.prepare("SELECT key, value, expires_at FROM jetavie_kv WHERE expires_at IS NULL OR expires_at > ? OR typeof(expires_at) != 'integer' OR expires_at <= 0"),
        allPrefix: connection.prepare("SELECT key, value, expires_at FROM jetavie_kv WHERE substr(key, 1, length(?)) = ? AND (expires_at IS NULL OR expires_at > ? OR typeof(expires_at) != 'integer' OR expires_at <= 0)"),
        clearAll: connection.prepare('DELETE FROM jetavie_kv'),
        clearPrefix: connection.prepare('DELETE FROM jetavie_kv WHERE substr(key, 1, length(?)) = ?'),
        countAll: connection.prepare('SELECT COUNT(*) AS count FROM jetavie_kv'),
        exists: connection.prepare('SELECT 1 FROM jetavie_kv WHERE key = ?')
      };
      return this;
    } catch (error) {
      try { connection.close(); } catch { /* Keep the original initialization error. */ }
      this.db = null;
      this.statements = null;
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
    const row = this.statements.get.get(key);
    if (!row) return null;
    this.validateExpiresAt(row.expires_at, key);
    if (row.expires_at !== null && row.expires_at <= Date.now()) return null;
    return { value: this.parseValue(row.value, key), expiresAt: row.expires_at };
  }

  writeRow(key, value, expiresAt = null) {
    this.statements.upsert.run(key, JSON.stringify(value), expiresAt, Date.now());
  }

  async get(key) {
    this.assertConnected();
    const row = this.readRow(key);
    if (!row) {
      if (!this.options.readonly) this.statements.deleteExpired.run(key, Date.now());
      return null;
    }
    return row.value;
  }

  async set(key, value, options = {}) {
    return (await this.batch([{ type: 'set', key, value, options }]))[0];
  }

  async has(key) {
    this.assertConnected();
    const present = this.readRow(key) !== null;
    if (!present && !this.options.readonly) {
      this.statements.deleteExpired.run(key, Date.now());
    }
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
    if (this.options.readonly) throw new ReadOnlyError();
    const execute = this.db.transaction(items => items.map(operation => {
      const current = this.readRow(operation.key);
      if (operation.type === 'set') {
        this.writeRow(operation.key, operation.value, operation.options?.ttl ? Math.ceil(Date.now() + operation.options.ttl) : null);
        return operation.value;
      }
      if (operation.type === 'delete') {
        this.statements.delete.run(operation.key);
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
    const now = Date.now();

    // Reuse the two bounded query shapes; no per-call SQL preparation.
    if (!this.options.readonly) {
      if (prefix) this.statements.purgeExpiredPrefix.run(prefix, prefix, now);
      else this.statements.purgeExpiredAll.run(now);
    }

    const rows = prefix
      ? this.statements.allPrefix.iterate(prefix, prefix, now)
      : this.statements.all.iterate(now);
    const result = {};
    for (const row of rows) {
      this.validateExpiresAt(row.expires_at, row.key);
      Object.defineProperty(result, row.key, {
        value: this.parseValue(row.value, row.key), enumerable: true, configurable: true, writable: true
      });
    }
    return result;
  }

  async clear(prefix = '') {
    this.assertConnected();
    if (this.options.readonly) throw new ReadOnlyError();
    if (!prefix) this.statements.clearAll.run();
    else this.statements.clearPrefix.run(prefix, prefix);
  }

  async backup(destination, options = {}) {
    this.assertConnected();
    if (typeof destination !== 'string' || !destination.trim()) {
      throw new TypeError('Backup destination must be a non-empty file path.');
    }
    validatePlainObject(options, 'Backup options');
    const target = resolve(destination);
    await mkdir(dirname(target), { recursive: true });

    if (this.path !== ':memory:') {
      // Resolve aliases as well as lexical paths: a symlink or hard link to
      // the live database must never be handed to SQLite's backup API.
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
        targetRealPath = resolve(await realpath(dirname(target)), basename(target));
      }
      const sameFile = targetStat &&
        sourceStat.dev === targetStat.dev && sourceStat.ino === targetStat.ino;
      if (targetRealPath === sourceRealPath || sameFile) {
        throw new TypeError('Backup destination must not be the source database file or an alias of it.');
      }
    }

    // Back up to a unique sibling file first, then atomically replace the
    // destination directory entry. This avoids writing through a destination
    // hard link/symlink if the path is swapped after the alias check above.
    const temporary = resolve(dirname(target), '.' + basename(target) + '.' + process.pid + '.' + randomUUID() + '.backup.tmp');
    try {
      const result = await this.db.backup(temporary, options);
      await rename(temporary, target);
      return result;
    } finally {
      await rm(temporary, { force: true }).catch(() => {});
    }
  }

  async replaceAll(data) {
    this.assertConnected();
    if (this.options.readonly) throw new ReadOnlyError();
    const replace = this.db.transaction(snapshot => {
      const previousCount = this.statements.countAll.get().count;
      let retained = 0;
      for (const key in snapshot) {
        if (Object.hasOwn(snapshot, key) && this.statements.exists.get(key)) retained++;
      }
      this.statements.clearAll.run();
      const now = Date.now();
      for (const key in snapshot) {
        if (!Object.hasOwn(snapshot, key)) continue;
        this.statements.upsert.run(key, JSON.stringify(snapshot[key]), null, now);
      }
      return Math.max(0, previousCount - retained);
    });
    return replace.immediate(data);
  }

  async close() {
    if (this.db) {
      this.db.close();
      this.db = null;
      this.statements = null;
    }
  }
}
