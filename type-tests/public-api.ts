import JetavieDB, {
  CorruptDatabaseError,
  JetavieError,
  JsonAdapter,
  MemoryAdapter,
  NotConnectedError,
  ReadOnlyError,
  SQLiteAdapter,
  UnsupportedOperationError,
  type BatchOperation,
  type JetavieDBOptions,
  type SetOptions,
  type StorageAdapter,
  type SQLiteAdapterOptions,
  type JsonAdapterOptions,
  type SQLiteBackupOptions
} from '@jetavie/db';

const options: JetavieDBOptions = { adapter: 'memory' };
const sqliteDbOptions: JetavieDBOptions = { adapter: 'sqlite', path: './data.db', timeout: 1000 };
const jsonDbOptions: JetavieDBOptions = { adapter: 'json', path: './data.json' };
// @ts-expect-error SQLite-only settings are not valid for JSON databases.
const invalidJsonDbOptions: JetavieDBOptions = { adapter: 'json', readonly: true };
// @ts-expect-error Memory databases do not accept filesystem settings.
const invalidMemoryDbOptions: JetavieDBOptions = { adapter: 'memory', path: './data.db' };
const db = new JetavieDB(options);
const count: Promise<number> = db.increment('counter');
const decremented: Promise<number> = db.decrement('counter', 2);
const profile = db.collection<{ name: string }>('profiles');
const user: Promise<{ name: string } | null> = profile.get('1001');
const collectionRows: Promise<Record<string, { name: string }>> = profile.all();
const operations: BatchOperation[] = [
  { type: 'set', key: 'enabled', value: true, options: { ttl: 1000 } },
  { type: 'increment', key: 'counter', amount: 1 },
  { type: 'decrement', key: 'counter', amount: 1 },
  { type: 'update', key: 'profile', patch: { active: true } },
  { type: 'delete', key: 'old' }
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
  async backup() { return { totalPages: 1, remainingPages: 0 }; },
  async replaceAll(data) { return Object.keys(data).length; }
};

const customDb = new JetavieDB({ adapter: customAdapter });
const snapshot = db.export();
const importResult = db.import({
  format: '@jetavie/db',
  version: 1,
  data: { healthy: true }
}, { mode: 'replace' });
const setOptions: SetOptions = { ttl: 5000 };
const sqliteOptions: SQLiteAdapterOptions = { path: ':memory:', timeout: 1000, readonly: true };
const jsonOptions: JsonAdapterOptions = { path: './data.json' };
const backupOptions: SQLiteBackupOptions = { progress: ({ totalPages, remainingPages }) => totalPages - remainingPages };
// @ts-expect-error SQLite-only options are not accepted by the JSON adapter.
new JsonAdapter({ readonly: true });
// @ts-expect-error JSON adapter only accepts its path option.
new JsonAdapter({ timeout: 1000 });
const adapters: StorageAdapter[] = [
  new SQLiteAdapter(sqliteOptions),
  new JsonAdapter(jsonOptions),
  new MemoryAdapter()
];
const errors: JetavieError[] = [
  new NotConnectedError(),
  new ReadOnlyError(),
  new UnsupportedOperationError('atomic batch operations'),
  new CorruptDatabaseError()
];

void sqliteDbOptions;\nvoid jsonDbOptions;\nvoid invalidJsonDbOptions;\nvoid invalidMemoryDbOptions;\nvoid count;
void decremented;
void user;
void collectionRows;
void operations;
void customDb;
void snapshot;
void importResult;
void setOptions;
void adapters;
void errors;
void backupOptions;
