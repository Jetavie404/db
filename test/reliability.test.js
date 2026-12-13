import test from 'node:test';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { link, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JetavieDB, UnsupportedOperationError, CorruptDatabaseError } from '../src/index.js';

test('JSON adapter persists absolute TTL expiry across reconnects', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-json-ttl-reopen-'));
  const path = join(dir, 'data.json');
  try {
    const first = new JetavieDB({ adapter: 'json', path });
    await first.connect();
    await first.set('still-live', { value: 1 }, { ttl: 1500 });
    await first.set('will-expire', { value: 2 }, { ttl: 80 });
    await first.close();

    const second = new JetavieDB({ adapter: 'json', path });
    await second.connect();
    assert.deepEqual(await second.get('still-live'), { value: 1 });
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(await second.get('will-expire'), null);
    await second.close();

    const third = new JetavieDB({ adapter: 'json', path });
    await third.connect();
    assert.deepEqual(await third.get('still-live'), { value: 1 });
    assert.equal(await third.has('will-expire'), false);
    await third.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

function createCustomAdapter({ withBatch = false } = {}) {
  const values = new Map();
  let connected = false;
  const adapter = {
    async connect() { connected = true; return this; },
    async close() { connected = false; },
    assertConnected() {
      if (!connected) throw new Error('fixture adapter is not connected');
    },
    async get(key) { this.assertConnected(); return values.has(key) ? structuredClone(values.get(key)) : null; },
    async set(key, value) { this.assertConnected(); values.set(key, structuredClone(value)); return value; },
    async has(key) { this.assertConnected(); return values.has(key); },
    async delete(key) { this.assertConnected(); return values.delete(key); },
    async all(prefix = '') {
      this.assertConnected();
      return Object.fromEntries([...values].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => [key, structuredClone(value)]));
    },
    async clear(prefix = '') {
      this.assertConnected();
      for (const key of values.keys()) if (key.startsWith(prefix)) values.delete(key);
    }
  };
  if (withBatch) {
    adapter.batch = async operations => {
      adapter.assertConnected();
      const snapshot = new Map([...values].map(([key, value]) => [key, structuredClone(value)]));
      try {
        return operations.map(operation => {
          const current = values.has(operation.key) ? values.get(operation.key) : null;
          if (operation.type === 'set') {
            values.set(operation.key, structuredClone(operation.value));
            return operation.value;
          }
          if (operation.type === 'delete') return values.delete(operation.key);
          if (operation.type === 'increment') {
            if (current !== null && typeof current !== 'number') throw new TypeError('Stored value is not a number.');
            const next = (current ?? 0) + operation.amount;
            if (!Number.isFinite(next)) throw new RangeError('Numeric result must be finite.');
            values.set(operation.key, next);
            return next;
          }
          if (operation.type === 'update') {
            const base = current && typeof current === 'object' && !Array.isArray(current) ? current : {};
            const next = { ...base, ...operation.patch };
            values.set(operation.key, structuredClone(next));
            return next;
          }
        });
      } catch (error) {
        values.clear();
        for (const [key, value] of snapshot) values.set(key, value);
        throw error;
      }
    };
  }
  return adapter;
}

test('custom adapter satisfies the required CRUD lifecycle contract', async () => {
  const adapter = createCustomAdapter();
  const db = new JetavieDB({ adapter });
  await db.connect();
  assert.deepEqual(await db.set('users:1', { name: 'A' }), { name: 'A' });
  assert.deepEqual(await db.get('users:1'), { name: 'A' });
  assert.equal(await db.has('users:1'), true);
  assert.deepEqual(await db.all('users:'), { 'users:1': { name: 'A' } });
  assert.equal(await db.delete('users:1'), true);
  assert.equal(await db.has('users:1'), false);
  await db.set('groups:1', { name: 'B' });
  await db.clear('groups:');
  assert.deepEqual(await db.all(), {});
  await db.close();
  await assert.rejects(() => db.get('users:1'), /not connected/i);
});

test('custom adapter without batch rejects atomic operations with a typed error', async () => {
  const db = new JetavieDB({ adapter: createCustomAdapter() });
  await db.connect();
  await assert.rejects(
    () => db.batch([{ type: 'set', key: 'x', value: 1 }]),
    error => error instanceof UnsupportedOperationError && error.code === 'DB_UNSUPPORTED_OPERATION'
  );
  await assert.rejects(
    () => db.import({ format: '@jetavie/db', version: 1, data: { x: 1 } }),
    error => error instanceof UnsupportedOperationError && error.code === 'DB_UNSUPPORTED_OPERATION'
  );
  await db.close();
});

test('custom adapter runtime failures propagate without being swallowed', async () => {
  const adapter = createCustomAdapter();
  const expected = new Error('simulated adapter read failure');
  adapter.get = async () => { throw expected; };
  const db = new JetavieDB({ adapter });
  await db.connect();
  await assert.rejects(() => db.get('key'), error => error === expected);
  await db.close();
});


test('custom adapter batch contract supports atomic operations and rollback', async () => {
  const db = new JetavieDB({ adapter: createCustomAdapter({ withBatch: true }) });
  await db.connect();

  const results = await db.batch([
    { type: 'set', key: 'counter', value: 2 },
    { type: 'increment', key: 'counter', amount: 3 },
    { type: 'set', key: 'profile', value: { active: false } },
    { type: 'update', key: 'profile', patch: { active: true } }
  ]);
  assert.deepEqual(results, [2, 5, { active: false }, { active: true }]);
  assert.equal(await db.get('counter'), 5);
  assert.deepEqual(await db.get('profile'), { active: true });

  await assert.rejects(() => db.batch([
    { type: 'set', key: 'must-rollback', value: true },
    { type: 'increment', key: 'profile', amount: 1 }
  ]), /not a number/i);
  assert.equal(await db.has('must-rollback'), false);
  assert.deepEqual(await db.get('profile'), { active: true });
  await db.close();
});


test('JSON clear uses a shallow atomic replacement and restores state when persistence fails', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-json-clear-'));
  const path = join(dir, 'data.json');
  const db = new JetavieDB({ adapter: 'json', path });
  await db.connect();
  try {
    await db.batch([
      ...Array.from({ length: 300 }, (_, index) => ({
        type: 'set',
        key: `remove:${index}`,
        value: { index, nested: { stable: true } }
      })),
      { type: 'set', key: 'keep:one', value: { retained: true } }
    ]);

    const adapter = db.adapter;
    const originalStore = adapter.store;
    const originalPersist = adapter.persist.bind(adapter);
    adapter.persist = async () => { throw new Error('simulated clear persistence failure'); };

    await assert.rejects(() => db.clear('remove:'), /simulated clear persistence failure/);
    assert.equal(adapter.store, originalStore);
    assert.equal(await db.has('remove:150'), true);
    assert.deepEqual(await db.get('keep:one'), { retained: true });

    adapter.persist = originalPersist;
    await db.clear('remove:');
    assert.equal(await db.has('remove:150'), false);
    assert.deepEqual(await db.get('keep:one'), { retained: true });
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('JSON backup creates an independent atomic snapshot and rejects source aliases', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-json-backup-'));
  const sourcePath = join(dir, 'source.json');
  const backupPath = join(dir, 'nested', 'backup.json');
  const aliasPath = join(dir, 'source-link.json');
  const source = new JetavieDB({ adapter: 'json', path: sourcePath });
  let restored;
  try {
    await source.connect();
    await source.set('profile', { name: 'Ada', active: true });
    const result = await source.backup(backupPath);
    assert.ok(result.bytes > 0);
    await symlink(sourcePath, aliasPath);
    await assert.rejects(() => source.backup(sourcePath), /source JSON database/i);
    await assert.rejects(() => source.backup(aliasPath), /source JSON database/i);

    restored = new JetavieDB({ adapter: 'json', path: backupPath });
    await restored.connect();
    assert.deepEqual(await restored.get('profile'), { name: 'Ada', active: true });

    await source.set('profile', { name: 'Grace' });
    assert.deepEqual(await restored.get('profile'), { name: 'Ada', active: true });
  } finally {
    if (restored) await restored.close();
    await source.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('SQLite online backup creates an independent database that can be reopened', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-sqlite-backup-'));
  const sourcePath = join(dir, 'source.db');
  const backupPath = join(dir, 'nested', 'backup.db');
  const source = new JetavieDB({ adapter: 'sqlite', path: sourcePath });
  let restored;
  try {
    await source.connect();
    await source.set('backup:record', { value: 42 });
    const result = await source.backup(backupPath);
    assert.ok(result);
    assert.deepEqual(await source.get('backup:record'), { value: 42 });
    assert.deepEqual(
      source.adapter.db.pragma('integrity_check'),
      [{ integrity_check: 'ok' }]
    );

    restored = new JetavieDB({ adapter: 'sqlite', path: backupPath });
    await restored.connect();
    assert.deepEqual(await restored.get('backup:record'), { value: 42 });
    assert.deepEqual(
      restored.adapter.db.pragma('integrity_check'),
      [{ integrity_check: 'ok' }]
    );

    await source.set('backup:record', { value: 99 });
    assert.deepEqual(await restored.get('backup:record'), { value: 42 });
    assert.deepEqual(
      restored.adapter.db.pragma('integrity_check'),
      [{ integrity_check: 'ok' }]
    );
  } finally {
    if (restored) await restored.close();
    await source.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('SQLite backup rejects the source database path', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-sqlite-backup-self-'));
  const path = join(dir, 'source.db');
  const db = new JetavieDB({ adapter: 'sqlite', path });
  try {
    await db.connect();
    await assert.rejects(() => db.backup(path), /must not be the source database file/i);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('SQLite online backup replaces an existing destination with the source snapshot', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-sqlite-backup-overwrite-'));
  const sourcePath = join(dir, 'source.db');
  const destinationPath = join(dir, 'destination.db');
  const source = new JetavieDB({ adapter: 'sqlite', path: sourcePath });
  const destination = new JetavieDB({ adapter: 'sqlite', path: destinationPath });
  let restored;
  try {
    await source.connect();
    await source.set('source-only', { value: 'fresh' });

    await destination.connect();
    await destination.set('stale-only', { value: 'old' });
    await destination.close();

    await source.backup(destinationPath);

    restored = new JetavieDB({ adapter: 'sqlite', path: destinationPath, fileMustExist: true });
    await restored.connect();
    assert.deepEqual(await restored.get('source-only'), { value: 'fresh' });
    assert.equal(await restored.get('stale-only'), null);
  } finally {
    if (restored) await restored.close();
    await destination.close();
    await source.close();
    await rm(dir, { recursive: true, force: true });
  }
});



test('database can retry JSON connect after a filesystem initialization failure', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-json-connect-retry-'));
  const parent = join(dir, 'blocked-parent');
  const path = join(parent, 'data.json');
  const db = new JetavieDB({ adapter: 'json', path });
  try {
    await writeFile(parent, 'not a directory', 'utf8');
    await assert.rejects(() => db.connect());
    assert.equal(db.connected, false);

    await rm(parent, { force: true });
    await mkdir(parent);
    await db.connect();
    await db.set('recovered', { ok: true });
    assert.deepEqual(await db.get('recovered'), { ok: true });
    await db.close();
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});


test('SQLite rejects corrupt expiry storage classes and malformed JSON values', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-sqlite-corruption-'));
  const path = join(dir, 'data.db');
  const db = new JetavieDB({ adapter: 'sqlite', path });
  try {
    await db.connect();
    await db.set('bad-expiry', { safe: true });
    await db.set('bad-json', { safe: true });
    for (const key of ['zero-expiry', 'negative-expiry', 'fractional-expiry']) {
      await db.set(key, { safe: true });
    }

    // Simulate on-disk corruption without bypassing the adapter's read path.
    db.adapter.db.prepare('UPDATE jetavie_kv SET expires_at = ? WHERE key = ?').run('not-an-integer', 'bad-expiry');
    db.adapter.db.prepare('UPDATE jetavie_kv SET expires_at = ? WHERE key = ?').run(0, 'zero-expiry');
    db.adapter.db.prepare('UPDATE jetavie_kv SET expires_at = ? WHERE key = ?').run(-1, 'negative-expiry');
    db.adapter.db.prepare('UPDATE jetavie_kv SET expires_at = ? WHERE key = ?').run(1.5, 'fractional-expiry');
    db.adapter.db.prepare('UPDATE jetavie_kv SET value = ? WHERE key = ?').run('{broken', 'bad-json');

    await assert.rejects(
      () => db.get('bad-expiry'),
      error => error instanceof CorruptDatabaseError && error.code === 'DB_CORRUPT_DATABASE'
    );
    for (const key of ['zero-expiry', 'negative-expiry', 'fractional-expiry']) {
      await assert.rejects(
        () => db.get(key),
        error => error instanceof CorruptDatabaseError && error.code === 'DB_CORRUPT_DATABASE'
      );
    }
    await assert.rejects(
      () => db.get('bad-json'),
      error => error instanceof CorruptDatabaseError && error.code === 'DB_CORRUPT_DATABASE'
    );
    await assert.rejects(
      () => db.all(),
      error => error instanceof CorruptDatabaseError && error.code === 'DB_CORRUPT_DATABASE'
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});


test('JSON adapter reopens the last committed batch snapshot', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-json-durability-'));
  const path = join(dir, 'data.json');
  let db;
  try {
    db = new JetavieDB({ adapter: 'json', path });
    await db.connect();
    await db.batch([
      { type: 'set', key: 'profile', value: { name: 'Ada', active: true } },
      { type: 'set', key: 'counter', value: 7 },
      { type: 'increment', key: 'counter', amount: 5 }
    ]);
    await db.close();

    db = new JetavieDB({ adapter: 'json', path });
    await db.connect();
    assert.deepEqual(await db.get('profile'), { name: 'Ada', active: true });
    assert.equal(await db.get('counter'), 12);
  } finally {
    if (db) await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});


test('concurrent JSON increments are serialized and durable after reopen', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-json-concurrency-'));
  const path = join(dir, 'data.json');
  let db;
  try {
    db = new JetavieDB({ adapter: 'json', path });
    await db.connect();
    await db.set('counter', 0);

    const results = await Promise.all(
      Array.from({ length: 100 }, () => db.increment('counter'))
    );
    assert.equal(results.length, 100);
    assert.equal(await db.get('counter'), 100);

    await db.close();
    db = new JetavieDB({ adapter: 'json', path });
    await db.connect();
    assert.equal(await db.get('counter'), 100);
  } finally {
    if (db) await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});


test('SQLite backup rejects symlink and hard-link aliases of the live source', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-sqlite-backup-alias-'));
  const sourcePath = join(dir, 'source.db');
  const symlinkPath = join(dir, 'source-link.db');
  const hardlinkPath = join(dir, 'source-hardlink.db');
  const db = new JetavieDB({ adapter: 'sqlite', path: sourcePath });
  try {
    await db.connect();
    await db.set('safe', true);
    await symlink(sourcePath, symlinkPath);
    await link(sourcePath, hardlinkPath);

    await assert.rejects(
      () => db.backup(sourcePath),
      error => error instanceof TypeError && /source database/i.test(error.message)
    );
    await assert.rejects(
      () => db.backup(symlinkPath),
      error => error instanceof TypeError && /source database/i.test(error.message)
    );
    await assert.rejects(
      () => db.backup(hardlinkPath),
      error => error instanceof TypeError && /source database/i.test(error.message)
    );
    assert.equal(await db.get('safe'), true);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('JSON queued clear and batch preserve invocation order under concurrent scheduling', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-json-queue-order-'));
  const path = join(dir, 'data.json');
  const db = new JetavieDB({ adapter: 'json', path });
  try {
    await db.connect();
    await db.set('scope:old', 1);

    const clear = db.clear('scope:');
    const write = db.batch([
      { type: 'set', key: 'scope:new', value: 2 },
      { type: 'increment', key: 'scope:new', amount: 3 }
    ]);
    await Promise.all([clear, write]);

    assert.deepEqual(await db.all('scope:'), { 'scope:new': 5 });
    await db.close();

    const reopened = new JetavieDB({ adapter: 'json', path });
    await reopened.connect();
    assert.deepEqual(await reopened.all('scope:'), { 'scope:new': 5 });
    await reopened.close();
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});


test('JSON acknowledged writes survive abrupt process termination and reopen', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-json-process-exit-'));
  const path = join(dir, 'data.json');
  const moduleUrl = new URL('../src/index.js', import.meta.url).href;
  const script = [
    `import JetavieDB from ${JSON.stringify(moduleUrl)};`,
    `const db = new JetavieDB({ adapter: 'json', path: ${JSON.stringify(path)} });`,
    'await db.connect();',
    "await db.set('committed-before-exit', { durable: true });",
    'process.exit(0);'
  ].join('\n');

  try {
    await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
        stdio: 'ignore'
      });
      child.once('error', reject);
      child.once('exit', (code, signal) => {
        if (code === 0) resolve();
        else reject(new Error(`JSON writer subprocess exited with code ${code} and signal ${signal}.`));
      });
    });

    const reopened = new JetavieDB({ adapter: 'json', path });
    await reopened.connect();
    try {
      assert.deepEqual(await reopened.get('committed-before-exit'), { durable: true });
    } finally {
      await reopened.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});


test('JSON startup recovers the last committed snapshot and ignores an interrupted temp write', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-json-interrupted-write-'));
  const path = join(dir, 'data.json');
  let db;
  try {
    db = new JetavieDB({ adapter: 'json', path });
    await db.connect();
    await db.set('committed', { version: 1 });
    await db.close();
    db = null;

    // Simulate a process stopping after creating/writing its temporary
    // snapshot but before the atomic rename commits it as the database.
    await writeFile(`${path}.interrupted-process.partial.tmp`, '{"committed":');
    db = new JetavieDB({ adapter: 'json', path });
    await db.connect();
    assert.deepEqual(await db.get('committed'), { version: 1 });
    assert.equal(await db.get('uncommitted'), null);
    await db.set('after-recovery', true);
    await db.close();
    db = null;

    const reopened = new JetavieDB({ adapter: 'json', path });
    await reopened.connect();
    assert.deepEqual(await reopened.get('committed'), { version: 1 });
    assert.equal(await reopened.get('after-recovery'), true);
    await reopened.close();
  } finally {
    if (db) await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});


test('JSON atomic rename failure cleans temporary files, rolls back, and recovers the write queue', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-json-rename-failure-'));
  const path = join(dir, 'data.json');
  const db = new JetavieDB({ adapter: 'json', path });
  try {
    await db.connect();
    await db.set('committed', { version: 1 });

    // Replacing a directory with a file fails on supported platforms. This
    // exercises the real persist() rename path without mocking filesystem APIs.
    await rm(path);
    await mkdir(path);
    await assert.rejects(
      () => db.set('uncommitted', { version: 2 })
    );

    assert.deepEqual(await db.get('committed'), { version: 1 });
    assert.equal(await db.get('uncommitted'), null);
    assert.deepEqual(await readdir(dir), ['data.json']);

    await rm(path, { recursive: true });
    await db.set('after-recovery', true);
    await db.close();

    const reopened = new JetavieDB({ adapter: 'json', path });
    await reopened.connect();
    try {
      assert.deepEqual(await reopened.get('committed'), { version: 1 });
      assert.equal(await reopened.get('uncommitted'), null);
      assert.equal(await reopened.get('after-recovery'), true);
    } finally {
      await reopened.close();
    }
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
