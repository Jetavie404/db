import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JetavieDB } from '../src/index.js';

test('all built-in adapters isolate stored values from caller mutation', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-value-isolation-'));
  try {
    for (const adapter of ['memory', 'json', 'sqlite']) {
      const db = new JetavieDB({
        adapter,
        path: adapter === 'json' ? join(dir, 'data.json') : join(dir, 'data.db')
      });
      await db.connect();

      const original = { nested: { count: 1 }, list: ['a'] };
      await db.set('isolated', original);
      original.nested.count = 2;
      original.list.push('b');
      assert.deepEqual(await db.get('isolated'), { nested: { count: 1 }, list: ['a'] });

      const retrieved = await db.get('isolated');
      retrieved.nested.count = 3;
      retrieved.list.push('c');
      assert.deepEqual(await db.get('isolated'), { nested: { count: 1 }, list: ['a'] });

      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('shallow update semantics are consistent across built-in adapters', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-update-contract-'));
  try {
    for (const adapter of ['memory', 'json', 'sqlite']) {
      const db = new JetavieDB({
        adapter,
        path: adapter === 'json' ? join(dir, 'data.json') : join(dir, 'data.db')
      });
      await db.connect();

      await db.set('profile', { name: 'Example', score: 10, settings: { old: true } });
      const updated = await db.update('profile', { score: 11, settings: { fresh: true } });
      assert.deepEqual(updated, { name: 'Example', score: 11, settings: { fresh: true } });
      assert.deepEqual(await db.get('profile'), { name: 'Example', score: 11, settings: { fresh: true } });

      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('update and increment preserve the original TTL across built-in adapters', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-ttl-preservation-'));
  try {
    for (const adapter of ['memory', 'json', 'sqlite']) {
      const db = new JetavieDB({
        adapter,
        path: adapter === 'json' ? join(dir, 'ttl.json') : join(dir, 'ttl.db')
      });
      await db.connect();

      await db.set('short-lived', { count: 1 }, { ttl: 3000 });
      await db.set('counter', 1, { ttl: 3000 });
      // Exercise updates well before expiry, then wait beyond the full TTL.
      await new Promise(resolve => setTimeout(resolve, 200));
      await db.update('short-lived', { count: 2 });
      await db.increment('counter', 1);
      await new Promise(resolve => setTimeout(resolve, 3200));

      assert.equal(await db.get('short-lived'), null, `${adapter} update must not extend TTL`);
      assert.equal(await db.get('counter'), null, `${adapter} increment/set TTL behavior remains bounded`);
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('prefix clear behavior is consistent across built-in adapters', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-prefix-clear-'));
  try {
    for (const adapter of ['memory', 'json', 'sqlite']) {
      const db = new JetavieDB({
        adapter,
        path: adapter === 'json' ? join(dir, 'clear.json') : join(dir, 'clear.db')
      });
      await db.connect();

      await db.set('users:1', { id: 1 });
      await db.set('users:2', { id: 2 });
      await db.set('groups:1', { id: 3 });
      await db.clear('users:');

      assert.deepEqual(await db.all('users:'), {});
      assert.deepEqual(await db.all('groups:'), { 'groups:1': { id: 3 } });
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});


test('special object-property keys remain ordinary data across built-in adapters', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-special-keys-'));
  try {
    for (const adapter of ['memory', 'json', 'sqlite']) {
      const db = new JetavieDB({
        adapter,
        path: adapter === 'json' ? join(dir, 'special.json') : join(dir, 'special.db')
      });
      await db.connect();

      for (const key of ['__proto__', 'constructor', 'toString']) {
        await db.set(key, { storedKey: key });
      }

      const values = await db.all();
      assert.equal(Object.getPrototypeOf(values), Object.prototype);
      assert.deepEqual(Object.keys(values).sort(), ['__proto__', 'constructor', 'toString']);
      for (const key of ['__proto__', 'constructor', 'toString']) {
        assert.equal(Object.hasOwn(values, key), true);
        assert.deepEqual(values[key], { storedKey: key });
        assert.deepEqual(await db.get(key), { storedKey: key });
      }

      await db.clear();
      assert.deepEqual(await db.all(), {});
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
