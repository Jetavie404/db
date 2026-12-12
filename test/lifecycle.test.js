import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

test('completed operation contexts cannot bypass shutdown checks in detached tasks', async () => {
  let db;
  let detachedResult;
  const detachedFinished = new Promise(resolve => {
    const adapter = {
      async connect() {},
      async close() {},
      async get(key) {
        if (key === 'start') {
          setImmediate(async () => {
            try {
              await db.get('detached');
              detachedResult = 'resolved';
            } catch (error) {
              detachedResult = error.code;
            }
            resolve();
          });
        }
        return key;
      },
      async set(_key, value) { return value; },
      async has() { return false; },
      async delete() { return false; },
      async all() { return {}; },
      async clear() {}
    };
    db = new JetavieDB({ adapter });
  });

  await db.connect();
  assert.equal(await db.get('start'), 'start');
  await db.close();
  await detachedFinished;
  assert.equal(detachedResult, 'DB_NOT_CONNECTED');
});

test('close rejects instead of deadlocking when called inside an active operation', async () => {
  let db;
  const adapter = {
    async connect() {},
    async close() {},
    async get() { await db.close(); return 'unreachable'; },
    async set(_key, value) { return value; },
    async has() { return false; },
    async delete() { return false; },
    async all() { return {}; },
    async clear() {}
  };
  db = new JetavieDB({ adapter });
  await db.connect();

  await assert.rejects(
    () => db.get('trigger-close'),
    /cannot close the database from inside an active database operation/i
  );
  assert.equal(await db.has('still-connected'), false);
  await db.close();
});

test('close waits for an in-flight JSON write to become durable', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jetavie-close-write-'));
  const path = join(dir, 'data.json');
  try {
    const db = new JetavieDB({ adapter: 'json', path });
    await db.connect();

    const writing = db.set('shutdown:write', { persisted: true });
    const closing = db.close();
    await Promise.all([writing, closing]);

    const reopened = new JetavieDB({ adapter: 'json', path });
    await reopened.connect();
    assert.deepEqual(await reopened.get('shutdown:write'), { persisted: true });
    await reopened.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('reconnect from an active operation is rejected during shutdown', async () => {
  let db;
  let releaseRead;
  let startedRead;
  const readStarted = new Promise(resolve => { startedRead = resolve; });
  const readGate = new Promise(resolve => { releaseRead = resolve; });
  const adapter = {
    async connect() {},
    async close() {},
    async get() {
      startedRead();
      await readGate;
      await db.connect();
      return 'unreachable';
    },
    async set(_key, value) { return value; },
    async has() { return false; },
    async delete() { return false; },
    async all() { return {}; },
    async clear() {}
  };
  db = new JetavieDB({ adapter });
  await db.connect();

  const reading = db.get('reconnect-during-close');
  await readStarted;
  const closing = db.close();
  releaseRead();

  await assert.rejects(
    () => reading,
    /cannot reconnect the database from inside an active operation during shutdown/i
  );
  await closing;
});
