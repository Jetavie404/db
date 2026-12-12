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
