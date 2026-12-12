import Database from 'better-sqlite3';
import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

export class SQLiteAdapter {
  constructor(options = {}) {
    this.path = options.path === ':memory:' ? ':memory:' : resolve(options.path ?? './database/jetavie.db');
    this.options = options;
    this.db = null;
  }

  async connect() {
    if (this.path !== ':memory:') await mkdir(dirname(this.path), { recursive: true });
    this.db = new Database(this.path, {
      timeout: this.options.timeout ?? 5000,
      readonly: this.options.readonly ?? false,
      fileMustExist: this.options.fileMustExist ?? false
    });
    if (!this.options.readonly) {
      this.db.pragma('journal_mode = WAL');
      this.db.pragma('foreign_keys = ON');
      this.db.exec(`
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
  }

  assertConnected() {
    if (!this.db) throw new Error('Database is not connected. Call connect() first.');
  }

  async get(key) {
    this.assertConnected();
    const row = this.db.prepare('SELECT value, expires_at FROM jetavie_kv WHERE key = ?').get(key);
    if (!row) return null;
    if (row.expires_at && row.expires_at <= Date.now()) {
      if (!this.options.readonly) this.db.prepare('DELETE FROM jetavie_kv WHERE key = ?').run(key);
      return null;
    }
    return JSON.parse(row.value);
  }

  async set(key, value, options = {}) {
    this.assertConnected();
    if (this.options.readonly) throw new Error('Database is read-only.');
    const expiresAt = options.ttl ? Date.now() + options.ttl : null;
    this.db.prepare(`
      INSERT INTO jetavie_kv (key, value, expires_at, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET
        value = excluded.value,
        expires_at = excluded.expires_at,
        updated_at = excluded.updated_at
    `).run(key, JSON.stringify(value), expiresAt, Date.now());
    return value;
  }

  async has(key) {
    this.assertConnected();
    const row = this.db.prepare('SELECT expires_at FROM jetavie_kv WHERE key = ?').get(key);
    if (!row) return false;
    if (row.expires_at && row.expires_at <= Date.now()) {
      if (!this.options.readonly) this.db.prepare('DELETE FROM jetavie_kv WHERE key = ?').run(key);
      return false;
    }
    return true;
  }

  async delete(key) {
    this.assertConnected();
    if (this.options.readonly) throw new Error('Database is read-only.');
    return this.db.prepare('DELETE FROM jetavie_kv WHERE key = ?').run(key).changes > 0;
  }

  async all(prefix = '') {
    this.assertConnected();
    const rows = prefix
      ? this.db.prepare('SELECT key, value, expires_at FROM jetavie_kv WHERE substr(key, 1, length(?)) = ?').all(prefix, prefix)
      : this.db.prepare('SELECT key, value, expires_at FROM jetavie_kv').all();
    const result = {};
    const expired = [];
    for (const row of rows) {
      if (row.expires_at && row.expires_at <= Date.now()) {
        expired.push(row.key);
      } else {
        Object.defineProperty(result, row.key, {
          value: JSON.parse(row.value), enumerable: true, configurable: true, writable: true
        });
      }
    }
    if (expired.length && !this.options.readonly) {
      const remove = this.db.prepare('DELETE FROM jetavie_kv WHERE key = ?');
      this.db.transaction(keys => keys.forEach(key => remove.run(key)))(expired);
    }
    return result;
  }

  async clear(prefix = '') {
    this.assertConnected();
    if (this.options.readonly) throw new Error('Database is read-only.');
    if (!prefix) this.db.prepare('DELETE FROM jetavie_kv').run();
    else this.db.prepare('DELETE FROM jetavie_kv WHERE substr(key, 1, length(?)) = ?').run(prefix, prefix);
  }

  async close() {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }
}
