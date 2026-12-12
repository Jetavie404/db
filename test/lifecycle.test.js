import test from 'node:test';
import assert from 'node:assert/strict';
import { JetavieDB } from '../src/index.js';

test('a failed adapter close can be retried without losing the connection state', async () => {
  let closeAttempts = 0;
  const adapter = {
    async connect() {},
    async close() {
      closeAttempts++;
      if (closeAttempts === 1) throw new Error('temporary close failure');
    },
    async get(key) { return key; },
    async set(_key, value) { return value; },
    async has() { return false; },
    async delete() { return false; },
    async all() { return {}; },
    async clear() {}
  };

  const db = new JetavieDB({ adapter });
  await db.connect();

  await assert.rejects(() => db.close(), /temporary close failure/);
  assert.equal(await db.get('still-connected'), 'still-connected');

  await db.close();
  assert.equal(closeAttempts, 2);
  await assert.rejects(() => db.get('closed'), error => error.code === 'DB_NOT_CONNECTED');
});
