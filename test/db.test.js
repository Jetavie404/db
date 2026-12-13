import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JetavieDB, JsonAdapter, NotConnectedError, ReadOnlyError, UnsupportedOperationError, CorruptDatabaseError } from '../src/index.js';

test('API option and operation objects reject accessors without executing them', async () => {
  const db = new JetavieDB({ adapter: 'memory' });
  await db.connect();
  let getterCalls = 0;

  const setOptions = {};
  Object.defineProperty(setOptions, 'ttl', {
    enumerable: true,
    get() { getterCalls++; return 1000; }
  });
  await assert.rejects(() => db.set('unsafe-options', 'value', setOptions), /accessor/i);

  const operation = { key: 'unsafe-batch' };
  Object.defineProperty(operation, 'type', {
    enumerable: true,
    get() { getterCalls++; return 'set'; }
  });
  await assert.rejects(() => db.batch([operation]), /accessor/i);

  const importOptions = {};
  Object.defineProperty(importOptions, 'mode', {
    enumerable: true,
    get() { getterCalls++; return 'replace'; }
  });
  await assert.rejects(() => db.import({
    format: '@jetavie/db',
    version: 1,
    data: {}
  }, importOptions), /accessor/i);

  assert.equal(getterCalls, 0);
  assert.deepEqual(await db.all(), {});
  await db.close();
});

test('memory adapter supports core operations and collections', async () => {
  const db = new JetavieDB({ adapter: 'memory' });
  await db.connect();
  await db.set('users:1', { name: 'Test', limit: 10 });
  assert.deepEqual(await db.get('users:1'), { name: 'Test', limit: 10 });
  assert.equal(await db.has('users:1'), true);
  assert.deepEqual(await db.update('users:1', { limit: 20 }), { name: 'Test', limit: 20 });
  assert.equal(await db.increment('counter'), 1);
  assert.equal(await db.decrement('counter', 2), -1);
  const users = db.collection('users');
  await users.set('2', { name: 'Another' });
  assert.deepEqual(await users.all(), { '1': { name: 'Test', limit: 20 }, '2': { name: 'Another' } });
  assert.throws(() => users.get(''), /key/i);
  assert.equal(await db.delete('users:1'), true);
  await db.close();
});

test('memory ttl expires values on get and has', async () => {
  const db = new JetavieDB({ adapter: 'memory' });
  await db.connect();
  await db.set('short-lived', 'value', { ttl: 15 });
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(await db.get('short-lived'), null);
  assert.equal(await db.has('short-lived'), false);
  await db.close();
});

test('JSON adapter connect is idempotent while already connected', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-json-connect-idempotent-'));
  const path = join(dir, 'data.json');
  try {
    const adapter = new JsonAdapter({ path });
    await adapter.connect();
    await adapter.set('live', { value: true });
    const originalStore = adapter.store;

    await adapter.connect();

    assert.equal(adapter.store, originalStore, 'repeated connect must not replace the live in-memory store');
    assert.deepEqual(await adapter.get('live'), { value: true });
    await adapter.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('json adapter persists values between instances', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-db-'));
  const path = join(dir, 'data.json');
  try {
    const first = new JetavieDB({ adapter: 'json', path });
    await first.connect();
    await first.set('settings', { enabled: true });
    await first.close();

    const second = new JetavieDB({ adapter: 'json', path });
    await second.connect();
    assert.deepEqual(await second.get('settings'), { enabled: true });
    await second.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('sqlite adapter persists data and handles prefix collections', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-sqlite-'));
  const path = join(dir, 'data.db');
  try {
    const db = new JetavieDB({ path });
    await db.connect();
    await db.set('users:1', { name: 'SQLite' });
    await db.set('groups:1', { name: 'Group' });
    assert.deepEqual(await db.get('users:1'), { name: 'SQLite' });
    assert.deepEqual(await db.all('users:'), { 'users:1': { name: 'SQLite' } });
    assert.deepEqual(await db.collection('users').all(), { '1': { name: 'SQLite' } });
    await db.close();

    const reopened = new JetavieDB({ path });
    await reopened.connect();
    assert.deepEqual(await reopened.get('users:1'), { name: 'SQLite' });
    await reopened.clear('users:');
    assert.equal(await reopened.has('users:1'), false);
    assert.equal(await reopened.has('groups:1'), true);
    await reopened.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('database validates keys, portable JSON values, and TTL options', async () => {
  const db = new JetavieDB({ adapter: 'memory' });
  await assert.rejects(() => db.get('x'), /not connected/i);
  await db.connect();
  await assert.rejects(() => db.set('', 1), /key/i);
  await assert.rejects(() => db.set('x', undefined), /JSON-serializable/i);
  await assert.rejects(() => db.set('x', 1n), /JSON-serializable/i);
  await assert.rejects(() => db.set('x', NaN), /finite number/i);
  await assert.rejects(() => db.set('x', { date: new Date() }), /plain object/i);
  await assert.rejects(() => db.set('x', 1, { ttl: 0 }), /TTL/i);
  await assert.rejects(() => db.update('x', new Date()), /plain object/i);
  assert.throws(() => db.collection('users').get(''), /key/i);
  await db.close();
});

test('JSON validation rejects values that stringify would silently alter', async () => {
  const db = new JetavieDB({ adapter: 'memory' });
  await db.connect();

  let getterCalls = 0;
  const accessor = {};
  Object.defineProperty(accessor, 'secret', {
    enumerable: true,
    get() { getterCalls++; return 'value'; }
  });
  const hidden = {};
  Object.defineProperty(hidden, 'secret', { value: 'value', enumerable: false });
  const symbolKey = { [Symbol('hidden')]: 'value' };
  const arrayExtra = ['valid'];
  arrayExtra.note = 'not serialized';
  const sparse = new Array(1);

  for (const value of [accessor, hidden, symbolKey, arrayExtra, sparse]) {
    await assert.rejects(() => db.set('invalid', value), /properties|sparse/i);
  }
  assert.equal(getterCalls, 0, 'validation must not execute getters');
  assert.equal(await db.has('invalid'), false);

  const safe = { nested: [{ value: 1 }], ['__proto__']: { safe: true } };
  await db.set('safe', safe);
  assert.deepEqual(await db.get('safe'), safe);
  await db.close();
});

test('TTL works consistently across all adapters', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-ttl-'));
  try {
    for (const adapter of ['memory', 'json', 'sqlite']) {
      const db = new JetavieDB({
        adapter,
        path: adapter === 'json' ? join(dir, 'ttl.json') : join(dir, 'ttl.db')
      });
      await db.connect();
      await db.clear('nothing:');
      await db.set('expires', { ok: true }, { ttl: 20 });
      await new Promise(resolve => setTimeout(resolve, 35));
      assert.equal(await db.get('expires'), null, `${adapter} get should hide expired values`);
      assert.equal(await db.has('expires'), false, `${adapter} has should hide expired values`);
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('special object-like keys are preserved safely', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-keys-'));
  try {
    for (const adapter of ['memory', 'json', 'sqlite']) {
      const db = new JetavieDB({
        adapter,
        path: adapter === 'json' ? join(dir, 'keys.json') : join(dir, 'keys.db')
      });
      await db.connect();
      await db.set('__proto__', { safe: true });
      assert.deepEqual(await db.get('__proto__'), { safe: true });
      assert.deepEqual(await db.all(), Object.fromEntries([['__proto__', { safe: true }]]));
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('atomic increments preserve concurrent updates across adapters', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-atomic-'));
  try {
    for (const adapter of ['memory', 'json', 'sqlite']) {
      const db = new JetavieDB({
        adapter,
        path: adapter === 'json' ? join(dir, 'atomic.json') : join(dir, 'atomic.db')
      });
      await db.connect();
      await Promise.all(Array.from({ length: 75 }, () => db.increment('counter')));
      assert.equal(await db.get('counter'), 75, `${adapter} lost concurrent increments`);
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('batch and transaction commit atomically or roll back completely', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-batch-'));
  try {
    for (const adapter of ['memory', 'json', 'sqlite']) {
      const db = new JetavieDB({
        adapter,
        path: adapter === 'json' ? join(dir, 'batch.json') : join(dir, 'batch.db')
      });
      await db.connect();
      const results = await db.batch([
        { type: 'set', key: 'profile', value: { name: 'A' } },
        { type: 'increment', key: 'visits', amount: 2 },
        { type: 'update', key: 'profile', patch: { active: true } }
      ]);
      assert.deepEqual(results, [{ name: 'A' }, 2, { name: 'A', active: true }]);
      assert.deepEqual(await db.get('profile'), { name: 'A', active: true });
      assert.equal(await db.get('visits'), 2);

      await assert.rejects(() => db.transaction([
        { type: 'set', key: 'should-rollback', value: true },
        { type: 'increment', key: 'profile', amount: 1 }
      ]), /not a number/i);
      assert.equal(await db.has('should-rollback'), false);
      assert.deepEqual(await db.get('profile'), { name: 'A', active: true });
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('batch validates all operations before changing data', async () => {
  const db = new JetavieDB({ adapter: 'memory' });
  await db.connect();
  await assert.rejects(() => db.batch([
    { type: 'set', key: 'valid', value: 1 },
    { type: 'unknown', key: 'invalid' }
  ]), /unsupported batch operation/i);
  assert.equal(await db.has('valid'), false);
  await assert.rejects(() => db.decrement('counter', -1), /non-negative/i);
  await db.close();
});

test('sqlite atomic increments work across separate connections', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-multi-'));
  const path = join(dir, 'shared.db');
  const first = new JetavieDB({ path });
  const second = new JetavieDB({ path });
  try {
    await Promise.all([first.connect(), second.connect()]);
    await Promise.all(Array.from({ length: 100 }, (_, index) =>
      (index % 2 ? first : second).increment('shared-counter')
    ));
    assert.equal(await first.get('shared-counter'), 100);
  } finally {
    await Promise.all([first.close(), second.close()]);
    await rm(dir, { recursive: true, force: true });
  }
});

test('sqlite readonly mode allows reads and rejects mutations', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-readonly-'));
  const path = join(dir, 'readonly.db');
  try {
    const writable = new JetavieDB({ path });
    await writable.connect();
    await writable.set('config', { enabled: true });
    await writable.close();

    const readonly = new JetavieDB({ path, readonly: true, fileMustExist: true });
    await readonly.connect();
    assert.deepEqual(await readonly.get('config'), { enabled: true });
    await assert.rejects(() => readonly.set('config', { enabled: false }), /read-only/i);
    await assert.rejects(() => readonly.delete('config'), /read-only/i);
    await assert.rejects(() => readonly.update('config', { enabled: false }), /read-only/i);
    await assert.rejects(() => readonly.increment('counter'), /read-only/i);
    await assert.rejects(() => readonly.batch([{ type: 'set', key: 'blocked', value: true }]), /read-only/i);
    await assert.rejects(() => readonly.clear(), error => error instanceof ReadOnlyError && error.code === 'DB_READ_ONLY');
    await readonly.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('adapters support repeated connect, close, and reconnect lifecycle', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-lifecycle-'));
  try {
    for (const adapter of ['memory', 'json', 'sqlite']) {
      const db = new JetavieDB({
        adapter,
        path: adapter === 'json' ? join(dir, 'life.json') : join(dir, 'life.db')
      });
      await db.connect();
      await db.connect();
      await db.set('lifecycle', { ready: true });
      await db.close();
      await db.close();
      await assert.rejects(() => db.get('lifecycle'), /not connected/i);
      await db.connect();
      assert.deepEqual(await db.get('lifecycle'), { ready: true });
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});


test('json all removes expired rows through the serialized write queue', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-json-expiry-'));
  const path = join(dir, 'expiry.json');
  try {
    const db = new JetavieDB({ adapter: 'json', path });
    await db.connect();
    await db.set('temporary', 'value', { ttl: 15 });
    await new Promise(resolve => setTimeout(resolve, 25));
    assert.deepEqual(await db.all(), {});
    await db.close();

    const reopened = new JetavieDB({ adapter: 'json', path });
    await reopened.connect();
    assert.deepEqual(await reopened.all(), {});
    await reopened.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('SQLite-only options are rejected by JSON and Memory adapters', () => {
  for (const adapter of ['json', 'memory']) {
    assert.throws(
      () => new JetavieDB({ adapter, readonly: true }),
      /only supported by the SQLite adapter/i
    );
    assert.throws(
      () => new JetavieDB({ adapter, fileMustExist: true }),
      /only supported by the SQLite adapter/i
    );
  }
});


test('delete returns false for expired values consistently across adapters', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-expired-delete-'));
  try {
    for (const adapter of ['memory', 'json', 'sqlite']) {
      const db = new JetavieDB({
        adapter,
        path: adapter === 'json' ? join(dir, 'expired.json') : join(dir, 'expired.db')
      });
      await db.connect();
      await db.set('expired-key', 'value', { ttl: 15 });
      await new Promise(resolve => setTimeout(resolve, 25));
      assert.equal(await db.delete('expired-key'), false, `${adapter} should treat expired values as absent`);
      assert.equal(await db.has('expired-key'), false);
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});


test('versioned export and import support merge and replace modes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-export-import-'));
  try {
    for (const adapter of ['memory', 'json', 'sqlite']) {
      const path = join(dir, `${adapter}.db`);
      const source = new JetavieDB({ adapter, path });
      const target = new JetavieDB({ adapter, path: join(dir, `target-${adapter}.db`) });
      await Promise.all([source.connect(), target.connect()]);
      await source.set('users:1', { name: 'A' });
      await source.set('__proto__', { safe: true });
      const snapshot = await source.export();
      assert.equal(snapshot.format, '@jetavie/db');
      assert.equal(snapshot.version, 1);
      await target.set('keep', true);
      await target.import(snapshot);
      assert.deepEqual(await target.get('users:1'), { name: 'A' });
      assert.equal(await target.get('keep'), true);
      await target.set('remove-me', true);
      const result = await target.import(snapshot, { mode: 'replace' });
      assert.deepEqual(result, { imported: 2, deleted: 2 });
      assert.equal(await target.has('keep'), false);
      assert.deepEqual(await target.get('__proto__'), { safe: true });
      const disjoint = await target.import({
        format: '@jetavie/db', version: 1, data: { 'brand-new': true }
      }, { mode: 'replace' });
      assert.deepEqual(disjoint, { imported: 1, deleted: 2 });
      assert.equal(await target.has('users:1'), false);
      assert.equal(await target.get('brand-new'), true);
      await assert.rejects(() => target.import({ format: '@jetavie/db', version: 99, data: {} }), /unsupported/i);
      await assert.rejects(() => target.import({ format: '@jetavie/db', version: 1, data: { bad: undefined } }), /JSON-serializable/i);
      await Promise.all([source.close(), target.close()]);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});


test('public errors expose stable names and machine-readable codes', async () => {
  const db = new JetavieDB({ adapter: 'memory' });
  await assert.rejects(() => db.get('before-connect'), error =>
    error instanceof NotConnectedError && error.code === 'DB_NOT_CONNECTED'
  );
  await db.connect();
  const adapter = {
    connect: async () => {},
    close: async () => {},
    get: async () => null,
    set: async () => null,
    has: async () => false,
    delete: async () => false,
    all: async () => ({}),
    clear: async () => {}
  };
  const custom = new JetavieDB({ adapter });
  await custom.connect();
  await assert.rejects(() => custom.batch([{ type: 'set', key: 'x', value: 1 }]), error =>
    error instanceof UnsupportedOperationError &&
    error.code === 'DB_UNSUPPORTED_OPERATION' &&
    error.operation === 'atomic batch operations'
  );
  await custom.close();
  await db.close();
  assert.equal(new ReadOnlyError().code, 'DB_READ_ONLY');
});

test('custom adapter fallback update and increment work without optional methods', async () => {
  const values = new Map();
  const adapter = {
    async connect() {},
    async close() {},
    async get(key) { return values.has(key) ? structuredClone(values.get(key)) : null; },
    async set(key, value) { values.set(key, structuredClone(value)); return value; },
    async has(key) { return values.has(key); },
    async delete(key) { return values.delete(key); },
    async all(prefix = '') {
      return Object.fromEntries([...values].filter(([key]) => key.startsWith(prefix)));
    },
    async clear(prefix = '') {
      for (const key of values.keys()) if (key.startsWith(prefix)) values.delete(key);
    }
  };
  const db = new JetavieDB({ adapter });
  await db.connect();

  await db.set('profile', { name: 'A', score: 1 });
  assert.deepEqual(await db.update('profile', { score: 2 }), { name: 'A', score: 2 });
  assert.equal(await db.increment('counter', 3), 3);
  assert.equal(await db.increment('counter', 2), 5);
  await db.close();
});

test('import rejects hidden, symbol, and sparse snapshot data before mutation', async () => {
  const db = new JetavieDB({ adapter: 'memory' });
  await db.connect();
  await db.set('existing', 'keep');

  const hidden = {};
  Object.defineProperty(hidden, 'secret', { value: 'hidden', enumerable: false });
  const symbolData = { [Symbol('unsupported')]: 'hidden' };
  const sparseData = { items: new Array(1) };

  for (const data of [hidden, symbolData, sparseData]) {
    await assert.rejects(() => db.import({
      format: '@jetavie/db',
      version: 1,
      data
    }), /properties|sparse/i);
    assert.deepEqual(await db.all(), { existing: 'keep' });
  }

  await db.close();
});

test('import rejects accessor and unsupported snapshot properties without executing getters', async () => {
  const db = new JetavieDB({ adapter: 'memory' });
  await db.connect();
  let getterCalls = 0;
  const data = {};
  Object.defineProperty(data, 'dangerous', {
    enumerable: true,
    get() { getterCalls++; return 'unexpected'; }
  });
  const snapshot = { format: '@jetavie/db', version: 1, data };

  await assert.rejects(() => db.import(snapshot), /accessor/i);
  assert.equal(getterCalls, 0);
  assert.deepEqual(await db.all(), {});
  await db.close();
});


test('import rejects invalid options without mutating existing data', async () => {
  const db = new JetavieDB({ adapter: 'memory' });
  await db.connect();
  await db.set('preserve', true);
  const snapshot = { format: '@jetavie/db', version: 1, data: { replace: true } };
  await assert.rejects(() => db.import(snapshot, null), /options must be a plain object/i);
  await assert.rejects(() => db.import(snapshot, { mode: 'invalid' }), /import mode/i);
  assert.equal(await db.get('preserve'), true);
  assert.equal(await db.has('replace'), false);
  await db.close();
});


test('json adapter rejects malformed and structurally invalid database files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-json-corrupt-'));
  const path = join(dir, 'corrupt.json');
  try {
    await writeFile(path, '{"broken": ', 'utf8');
    const malformed = new JetavieDB({ adapter: 'json', path });
    await assert.rejects(() => malformed.connect(), error =>
      error instanceof CorruptDatabaseError && error.code === 'DB_CORRUPT_DATABASE'
    );

    await writeFile(path, JSON.stringify({ user: { expiresAt: null } }), 'utf8');
    const invalidRow = new JetavieDB({ adapter: 'json', path });
    await assert.rejects(() => invalidRow.connect(), error =>
      error instanceof CorruptDatabaseError && /record/i.test(error.message)
    );

    await writeFile(path, JSON.stringify({ user: { value: { ok: true }, expiresAt: 1.5 } }), 'utf8');
    const invalidExpiry = new JetavieDB({ adapter: 'json', path });
    await assert.rejects(() => invalidExpiry.connect(), error =>
      error instanceof CorruptDatabaseError && /record/i.test(error.message)
    );

    await writeFile(path, JSON.stringify({ user: { value: { ok: true }, expiresAt: null } }), 'utf8');
    const valid = new JetavieDB({ adapter: 'json', path });
    await valid.connect();
    assert.deepEqual(await valid.get('user'), { ok: true });
    await valid.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});


test('sqlite online backup creates a restorable snapshot', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-backup-'));
  const sourcePath = join(dir, 'source.db');
  const backupPath = join(dir, 'nested', 'backup.db');
  try {
    const source = new JetavieDB({ path: sourcePath });
    await source.connect();
    await source.set('profile:1', { name: 'Backup', active: true });
    await source.set('counter', 42);
    const progress = [];
    const result = await source.backup(backupPath, {
      progress(info) {
        progress.push(info);
        return 100;
      }
    });
    assert.equal(result.remainingPages, 0);
    assert.ok(result.totalPages > 0);
    assert.ok(progress.length > 0);
    await assert.rejects(() => source.backup(sourcePath), /must not be the source/i);
    await source.close();

    const restored = new JetavieDB({ path: backupPath, fileMustExist: true });
    await restored.connect();
    assert.deepEqual(await restored.get('profile:1'), { name: 'Backup', active: true });
    assert.equal(await restored.get('counter'), 42);
    await restored.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('JSON backup is supported while Memory backup remains unsupported', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-backup-adapter-'));
  try {
    const json = new JetavieDB({
      adapter: 'json',
      path: join(dir, 'database.json')
    });
    await json.connect();
    await json.set('backup:test', { ok: true });
    const result = await json.backup(join(dir, 'backup.json'));
    assert.ok(result.bytes > 0);
    await json.close();

    const memory = new JetavieDB({ adapter: 'memory' });
    await memory.connect();
    await assert.rejects(() => memory.backup(join(dir, 'memory-backup.json')), error =>
      error instanceof UnsupportedOperationError &&
      error.code === 'DB_UNSUPPORTED_OPERATION'
    );
    await memory.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});


test('json persistence serializes concurrent writes and cleans unique temp files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-json-durable-'));
  const path = join(dir, 'database.json');
  try {
    const db = new JetavieDB({ adapter: 'json', path });
    await db.connect();
    await Promise.all(Array.from({ length: 40 }, (_, index) =>
      db.set(`concurrent:${index}`, { index })
    ));
    const values = await db.all('concurrent:');
    assert.equal(Object.keys(values).length, 40);
    const files = await readdir(dir);
    assert.deepEqual(files.filter(name => name.endsWith('.tmp')), []);
    await db.close();

    const reopened = new JetavieDB({ adapter: 'json', path });
    await reopened.connect();
    assert.equal(Object.keys(await reopened.all('concurrent:')).length, 40);
    await reopened.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});


test('concurrent connect calls share one initialization and close is repeatable', async () => {
  let connects = 0;
  let closes = 0;
  const adapter = {
    async connect() { connects++; await new Promise(resolve => setTimeout(resolve, 10)); },
    async close() { closes++; },
    async get() { return null; },
    async set(_key, value) { return value; },
    async has() { return false; },
    async delete() { return false; },
    async all() { return {}; },
    async clear() {}
  };
  const db = new JetavieDB({ adapter });
  const results = await Promise.all(Array.from({ length: 20 }, () => db.connect()));
  assert.ok(results.every(result => result === db));
  assert.equal(connects, 1);
  await Promise.all(Array.from({ length: 10 }, () => db.close()));
  assert.equal(closes, 1);
  await assert.rejects(() => db.get('after-close'), error =>
    error instanceof NotConnectedError && error.code === 'DB_NOT_CONNECTED'
  );
  await db.connect();
  assert.equal(connects, 2);
  await db.close();
});

test('failed adapter initialization is cleaned up and can be retried', async () => {
  let attempts = 0;
  let closes = 0;
  const adapter = {
    async connect() { attempts++; if (attempts === 1) throw new Error('init failed'); },
    async close() { closes++; },
    async get() { return null; },
    async set(_key, value) { return value; },
    async has() { return false; },
    async delete() { return false; },
    async all() { return {}; },
    async clear() {}
  };
  const db = new JetavieDB({ adapter });
  await assert.rejects(() => db.connect(), /init failed/);
  assert.equal(closes, 1);
  await db.connect();
  assert.equal(attempts, 2);
  await db.close();
});


test('sqlite in-memory databases work without creating a disk database', async () => {
  const db = new JetavieDB({ path: ':memory:' });
  await db.connect();
  await db.set('volatile', { enabled: true });
  assert.deepEqual(await db.get('volatile'), { enabled: true });
  await db.close();

  const fresh = new JetavieDB({ path: ':memory:' });
  await fresh.connect();
  assert.equal(await fresh.get('volatile'), null);
  await fresh.close();
});

test('sqlite detects invalid serialized values with a typed corruption error', async () => {
  const Database = (await import('better-sqlite3')).default;
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-sqlite-corrupt-'));
  const path = join(dir, 'corrupt.db');
  try {
    const db = new JetavieDB({ path });
    await db.connect();
    await db.set('damaged', { safe: true });
    await db.close();

    const raw = new Database(path);
    raw.prepare('UPDATE jetavie_kv SET value = ? WHERE key = ?').run('{invalid-json', 'damaged');
    raw.close();

    const reopened = new JetavieDB({ path });
    await reopened.connect();
    await assert.rejects(() => reopened.get('damaged'), error =>
      error instanceof CorruptDatabaseError && error.code === 'DB_CORRUPT_DATABASE'
    );
    await assert.rejects(() => reopened.all(), error =>
      error instanceof CorruptDatabaseError && error.code === 'DB_CORRUPT_DATABASE'
    );
    await reopened.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('package self-reference exposes the documented public entry point', async () => {
  const pkg = await import('@jetavie/db');
  assert.equal(typeof pkg.JetavieDB, 'function');
  assert.equal(typeof pkg.default, 'function');
  assert.equal(typeof pkg.CorruptDatabaseError, 'function');
});

test('concurrent reconnect calls share initialization after an in-progress close', async () => {
  let connects = 0;
  let closes = 0;
  const adapter = {
    async connect() { connects++; },
    async close() {
      closes++;
      await new Promise(resolve => setTimeout(resolve, 20));
    },
    async get() { return null; },
    async set(_key, value) { return value; },
    async has() { return false; },
    async delete() { return false; },
    async all() { return {}; },
    async clear() {}
  };
  const db = new JetavieDB({ adapter });
  await db.connect();
  const closing = db.close();
  const reconnects = await Promise.all([db.connect(), db.connect(), db.connect()]);
  await closing;
  assert.ok(reconnects.every(result => result === db));
  assert.equal(connects, 2, 'only one new adapter initialization should run');
  assert.equal(closes, 1);
  await db.close();
});


test('close drains active operations and rejects new work until shutdown completes', async () => {
  let releaseRead;
  let startedRead;
  let closes = 0;
  const readStarted = new Promise(resolve => { startedRead = resolve; });
  const readGate = new Promise(resolve => { releaseRead = resolve; });
  const adapter = {
    async connect() {},
    async close() { closes++; },
    async get() {
      startedRead();
      await readGate;
      return 'completed';
    },
    async set(_key, value) { return value; },
    async has() { return false; },
    async delete() { return false; },
    async all() { return {}; },
    async clear() {}
  };
  const db = new JetavieDB({ adapter });
  await db.connect();

  const read = db.get('slow');
  await readStarted;
  const closing = db.close();
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(closes, 0, 'adapter must remain open while a read is active');
  await assert.rejects(() => db.get('new-work'), error =>
    error instanceof NotConnectedError && error.code === 'DB_NOT_CONNECTED'
  );

  releaseRead();
  assert.equal(await read, 'completed');
  await closing;
  assert.equal(closes, 1);

  await db.connect();
  assert.equal(await db.get('after-reconnect'), 'completed');
  await db.close();
});

test('composite export keeps its nested reads inside the active operation lease', async () => {
  let releaseAll;
  let startedAll;
  let closes = 0;
  const allStarted = new Promise(resolve => { startedAll = resolve; });
  const allGate = new Promise(resolve => { releaseAll = resolve; });
  const adapter = {
    async connect() {},
    async close() { closes++; },
    async get() { return null; },
    async set(_key, value) { return value; },
    async has() { return false; },
    async delete() { return false; },
    async all() {
      startedAll();
      await allGate;
      return { safe: true };
    },
    async clear() {}
  };
  const db = new JetavieDB({ adapter });
  await db.connect();

  const exporting = db.export();
  await allStarted;
  const closing = db.close();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(closes, 0, 'nested all() must remain protected by export() lease');

  releaseAll();
  const snapshot = await exporting;
  assert.deepEqual(snapshot.data, { safe: true });
  await closing;
  assert.equal(closes, 1);
});

test('TTL validation rejects expiry timestamps outside the safe integer range', async () => {
  const db = new JetavieDB({ adapter: 'memory' });
  await db.connect();
  await assert.rejects(
    () => db.set('overflow-ttl', 'value', { ttl: Number.MAX_SAFE_INTEGER }),
    /TTL.*safe millisecond expiry timestamp/i
  );
  await assert.rejects(
    () => db.batch([{ type: 'set', key: 'overflow-batch-ttl', value: true, options: { ttl: Number.MAX_VALUE } }]),
    /TTL.*safe millisecond expiry timestamp/i
  );
  assert.equal(await db.has('overflow-ttl'), false);
  assert.equal(await db.has('overflow-batch-ttl'), false);
  await db.close();
});

test('JSON persistence failure rolls back memory state and keeps the write queue usable', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-json-write-failure-'));
  const path = join(dir, 'data.json');
  try {
    const adapter = new JsonAdapter({ path });
    const db = new JetavieDB({ adapter });
    await db.connect();

    const persist = adapter.persist.bind(adapter);
    adapter.persist = async () => { throw new Error('simulated disk write failure'); };

    await assert.rejects(() => db.set('not-committed', { value: 1 }), /simulated disk write failure/);
    assert.equal(await db.get('not-committed'), null);

    adapter.persist = persist;
    await db.set('committed', { value: 2 });
    await db.close();

    const reopened = new JetavieDB({ adapter: 'json', path });
    await reopened.connect();
    assert.equal(await reopened.get('not-committed'), null);
    assert.deepEqual(await reopened.get('committed'), { value: 2 });
    await reopened.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('constructor and backup options reject accessors before executing them', async () => {
  let getterCalls = 0;
  const constructorOptions = {};
  Object.defineProperty(constructorOptions, 'adapter', {
    enumerable: true,
    get() { getterCalls++; return 'memory'; }
  });
  assert.throws(() => new JetavieDB(constructorOptions), /accessor/i);
  assert.equal(getterCalls, 0);

  const db = new JetavieDB({ adapter: 'memory' });
  await db.connect();
  const backupOptions = {};
  Object.defineProperty(backupOptions, 'progress', {
    enumerable: true,
    get() { getterCalls++; return () => 100; }
  });
  await assert.rejects(() => db.backup('./unused-backup.db', backupOptions), /accessor/i);
  assert.equal(getterCalls, 0);
  await db.close();
});

test('custom adapters are validated against the required adapter contract', () => {
  assert.throws(
    () => new JetavieDB({ adapter: { connect() {}, get() {} } }),
    /custom adapter is missing required methods: set, has, delete, all, clear, close/i
  );
});

test('sqlite reports invalid expiry metadata as a typed corruption error', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-sqlite-expiry-corrupt-'));
  const path = join(dir, 'data.db');
  try {
    const db = new JetavieDB({ path });
    await db.connect();
    db.adapter.db.prepare(
      'INSERT INTO jetavie_kv (key, value, expires_at, updated_at) VALUES (?, ?, ?, ?)'
    ).run('bad-expiry', JSON.stringify({ safe: true }), -1, Date.now());

    await assert.rejects(() => db.get('bad-expiry'), error =>
      error instanceof CorruptDatabaseError && error.code === 'DB_CORRUPT_DATABASE'
    );
    await assert.rejects(() => db.all(), error =>
      error instanceof CorruptDatabaseError && error.code === 'DB_CORRUPT_DATABASE'
    );
    await db.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});


test('SQLite busy timeout is honored when another connection holds a write lock', async () => {
  const Database = (await import('better-sqlite3')).default;
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-sqlite-busy-'));
  const path = join(dir, 'busy.db');
  const first = new JetavieDB({ path });
  const second = new JetavieDB({ path, timeout: 60 });
  let lock;
  try {
    // Initialize connections sequentially so the test measures the configured
    // write-lock timeout, not contention while both connections enable WAL.
    await first.connect();
    await second.connect();
    await first.set('ready', true);
    lock = new Database(path, { timeout: 60 });
    lock.exec('BEGIN IMMEDIATE');

    const started = Date.now();
    await assert.rejects(
      () => second.set('blocked', true),
      error => error && error.code === 'SQLITE_BUSY'
    );
    assert.ok(Date.now() - started >= 40, 'SQLite should wait close to the configured busy timeout');

    // Release the external write lock before verifying persisted state; reads
    // can also be blocked by SQLite's lock depending on journal state.
    lock.exec('ROLLBACK');
    assert.equal(lock.inTransaction, false);
    assert.equal(await first.get('blocked'), null);
  } finally {
    if (lock?.inTransaction) lock.exec('ROLLBACK');
    lock?.close();
    await Promise.all([first.close(), second.close()]);
    await rm(dir, { recursive: true, force: true });
  }
});

test('SQLite timeout rejects invalid configuration', () => {
  for (const timeout of [-1, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(
      () => new JetavieDB({ timeout }),
      error => error instanceof RangeError && /timeout/i.test(error.message)
    );
  }
  assert.doesNotThrow(() => new JetavieDB({ timeout: 0 }));
});

test('SQLite fileMustExist initialization failure can be retried after the file is created', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-sqlite-init-retry-'));
  const path = join(dir, 'created-later.db');
  const db = new JetavieDB({ path, fileMustExist: true });
  try {
    await assert.rejects(() => db.connect());
    const creator = new JetavieDB({ path });
    await creator.connect();
    await creator.set('created', true);
    await creator.close();

    await db.connect();
    assert.equal(await db.get('created'), true);
    await db.close();
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});


test('JSON adapter ignores abandoned temporary files and trusts only the primary file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-json-stale-temp-'));
  const path = join(dir, 'data.json');
  const stale = join(dir, 'data.json.12345.abandoned.tmp');
  try {
    await writeFile(path, JSON.stringify({ primary: { value: 'committed', expiresAt: null } }));
    await writeFile(stale, JSON.stringify({ primary: { value: 'uncommitted', expiresAt: null } }));

    const db = new JetavieDB({ adapter: 'json', path });
    await db.connect();
    assert.equal(await db.get('primary'), 'committed');
    assert.deepEqual((await readdir(dir)).sort(), ['data.json', 'data.json.12345.abandoned.tmp']);
    await db.close();

    const persisted = JSON.parse(await readFile(path, 'utf8'));
    assert.equal(persisted.primary.value, 'committed');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('fractional TTL values use safe integer expiry timestamps across adapters', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-fractional-ttl-'));
  try {
    for (const adapter of ['memory', 'json', 'sqlite']) {
      const dbPath = join(dir, `fractional-${adapter}.${adapter === 'json' ? 'json' : 'db'}`);
      const db = new JetavieDB({ adapter, path: dbPath });
      await db.connect();
      await db.set('fractional', 'valid', { ttl: 250.5 });
      assert.equal(await db.get('fractional'), 'valid', `${adapter} should accept fractional TTL milliseconds`);
      await db.close();

      if (adapter === 'json') {
        const reopened = new JetavieDB({ adapter, path: dbPath });
        await reopened.connect();
        assert.equal(await reopened.get('fractional'), 'valid');
        await reopened.close();
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});


test('JSON get and has persist lazy removal of expired records to disk', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-json-expired-read-'));
  const path = join(dir, 'data.json');
  try {
    const db = new JetavieDB({ adapter: 'json', path });
    await db.connect();
    await db.set('expired:get', 'value', { ttl: 20 });
    await db.set('expired:has', 'value', { ttl: 20 });
    await new Promise(resolve => setTimeout(resolve, 50));

    assert.equal(await db.get('expired:get'), null);
    assert.equal(await db.has('expired:has'), false);

    const persisted = JSON.parse(await readFile(path, 'utf8'));
    assert.equal(Object.hasOwn(persisted, 'expired:get'), false);
    assert.equal(Object.hasOwn(persisted, 'expired:has'), false);
    await db.close();

    const reopened = new JetavieDB({ adapter: 'json', path });
    await reopened.connect();
    assert.equal(await reopened.get('expired:get'), null);
    assert.equal(await reopened.has('expired:has'), false);
    await reopened.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});


test('direct JSON adapter construction validates options without invoking accessors', async () => {
  let getterCalls = 0;
  const options = {};
  Object.defineProperty(options, 'path', {
    enumerable: true,
    get() { getterCalls++; return './unsafe.json'; }
  });
  assert.throws(() => new JsonAdapter(options), /accessor/i);
  assert.equal(getterCalls, 0);
});

test('SQLite adapter snapshots validated options at construction', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-sqlite-options-snapshot-'));
  const path = join(dir, 'snapshot.db');
  const options = { path, timeout: 50 };
  const db = new JetavieDB(options);
  options.path = join(dir, 'mutated.db');
  options.readonly = true;
  try {
    await db.connect();
    await db.set('stable-config', true);
    assert.equal(await db.get('stable-config'), true);
    await db.close();
    assert.equal(await import('node:fs/promises').then(fs => fs.access(path).then(() => true, () => false)), true);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});


test('batch and collection batch reject sparse arrays and accessors before reading entries', async () => {
  const db = new JetavieDB({ adapter: 'memory' });
  await db.connect();
  try {
    const sparse = new Array(2);
    sparse[1] = { type: 'set', key: 'sparse', value: true };
    await assert.rejects(() => db.batch(sparse), /sparse arrays are not supported/i);

    let getterCalls = 0;
    const accessor = [];
    Object.defineProperty(accessor, '0', {
      enumerable: true,
      get() { getterCalls++; return { type: 'set', key: 'unsafe', value: true }; }
    });
    accessor.length = 1;
    await assert.rejects(() => db.batch(accessor), /accessor/i);
    await assert.rejects(() => db.collection('users').batch(accessor), /accessor/i);
    assert.equal(getterCalls, 0);
    assert.equal(await db.has('sparse'), false);
    assert.equal(await db.has('unsafe'), false);
  } finally {
    await db.close();
  }
});

test('batch rejects extra and symbol properties on the operation list', async () => {
  const db = new JetavieDB({ adapter: 'memory' });
  await db.connect();
  try {
    const withExtra = [{ type: 'set', key: 'extra', value: true }];
    withExtra.metadata = 'not an operation';
    await assert.rejects(() => db.batch(withExtra), /non-index array properties/i);

    const withSymbol = [{ type: 'set', key: 'symbol', value: true }];
    withSymbol[Symbol('metadata')] = true;
    await assert.rejects(() => db.batch(withSymbol), /symbol properties/i);
    assert.equal(await db.has('extra'), false);
    assert.equal(await db.has('symbol'), false);
  } finally {
    await db.close();
  }
});


test('JSON replace import restores the previous store after persistence failure', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-import-rollback-'));
  const path = join(dir, 'rollback.json');
  const db = new JetavieDB({ adapter: 'json', path });
  try {
    await db.connect();
    await db.set('keep', { stable: true });
    await db.set('remove', true);
    const adapter = db.adapter;
    const persist = adapter.persist.bind(adapter);
    let fail = true;
    adapter.persist = async () => {
      if (fail) throw new Error('simulated import persistence failure');
      return persist();
    };

    await assert.rejects(
      () => db.import({
        format: '@jetavie/db',
        version: 1,
        data: { replacement: { ready: true } }
      }, { mode: 'replace' }),
      /simulated import persistence failure/
    );
    assert.deepEqual(await db.all(), { keep: { stable: true }, remove: true });

    fail = false;
    await db.set('after-failure', true);
    assert.equal(await db.get('after-failure'), true);
    assert.deepEqual(await db.all(), {
      keep: { stable: true },
      remove: true,
      'after-failure': true
    });
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('JSON adapter can retry connect after a corrupt file is repaired', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-json-retry-corrupt-'));
  const path = join(dir, 'data.json');
  const adapter = new JsonAdapter({ path });
  try {
    await writeFile(path, '[]', 'utf8');
    await assert.rejects(() => adapter.connect(), error =>
      error instanceof CorruptDatabaseError && error.code === 'DB_CORRUPT_DATABASE'
    );
    assert.equal(adapter.connected, false);

    await writeFile(path, JSON.stringify({ recovered: { value: { ok: true }, expiresAt: null } }), 'utf8');
    await adapter.connect();
    assert.deepEqual(await adapter.get('recovered'), { ok: true });
    await adapter.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});


test('JSON adapter rejects malformed stored record shapes and expiry metadata', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-json-record-corrupt-'));
  const path = join(dir, 'data.json');
  const invalidDocuments = [
    { missingValue: { expiresAt: null } },
    { arrayRecord: { value: [], expiresAt: 'tomorrow' } },
    { zeroExpiry: { value: true, expiresAt: 0 } },
    { negativeExpiry: { value: true, expiresAt: -1 } },
    { fractionalExpiry: { value: true, expiresAt: 1.5 } }
  ];

  try {
    for (const document of invalidDocuments) {
      await writeFile(path, JSON.stringify(document), 'utf8');
      const adapter = new JsonAdapter({ path });
      await assert.rejects(() => adapter.connect(), error =>
        error instanceof CorruptDatabaseError && error.code === 'DB_CORRUPT_DATABASE'
      );
      assert.equal(adapter.connected, false);
      await adapter.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('JSON adapter rejects unsafe and non-integer expiry timestamps', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-json-expiry-range-'));
  const path = join(dir, 'data.json');
  const invalidExpiryValues = [
    Number.MAX_SAFE_INTEGER + 1,
    Number.MIN_SAFE_INTEGER,
    true,
    '12345',
    1.25
  ];

  try {
    for (const expiresAt of invalidExpiryValues) {
      await writeFile(path, JSON.stringify({
        invalid: { value: 'must not load', expiresAt }
      }), 'utf8');
      const adapter = new JsonAdapter({ path });
      await assert.rejects(() => adapter.connect(), error =>
        error instanceof CorruptDatabaseError && error.code === 'DB_CORRUPT_DATABASE'
      );
      assert.equal(adapter.connected, false);
      await adapter.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
