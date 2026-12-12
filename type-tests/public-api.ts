import JetavieDB, {
  NotConnectedError,
  type BatchOperation,
  type JetavieDBOptions,
  type StorageAdapter
} from '@jetavie/db';

const options: JetavieDBOptions = { adapter: 'memory' };
const db = new JetavieDB(options);
const count: Promise<number> = db.increment('counter');
const profile = db.collection<{ name: string }>('profiles');
const user: Promise<{ name: string } | null> = profile.get('1001');
const operations: BatchOperation[] = [
  { type: 'set', key: 'enabled', value: true },
  { type: 'increment', key: 'counter', amount: 1 },
  { type: 'update', key: 'profile', patch: { active: true } }
];

const customAdapter: StorageAdapter = {
  async connect() {},
  async get() { return null; },
  async set(_key, value) { return value; },
  async has() { return false; },
  async delete() { return false; },
  async all() { return {}; },
  async clear() {},
  async close() {},
  async backup() { return { totalPages: 1, remainingPages: 0 }; }
};

const customDb = new JetavieDB({ adapter: customAdapter });
const snapshot = db.export();
const importResult = db.import({
  format: '@jetavie/db',
  version: 1,
  data: { healthy: true }
}, { mode: 'replace' });
const lifecycleError: NotConnectedError | null = null;

void count;
void user;
void operations;
void customDb;
void snapshot;
void importResult;
void lifecycleError;
