# @jetavie/db

Local-first database toolkit for Node.js applications, Telegram bots, WhatsApp bots (Baileys), and other Node.js projects.

> **Status:** early development (0.1.0). The API and storage format may change before the first stable release.

## Why @jetavie/db?

Use a local database without setting up MongoDB, MySQL, Firebase, or a separate database server.

- **SQLite** — recommended persistent storage.
- **JSON** — lightweight file-based storage for single-process applications.
- **Memory** — temporary storage for tests and development.

The database runs on the same machine as your Node.js process. On VPS or hosting platforms, use persistent disk storage; ephemeral filesystems may be reset during redeployments.

## Requirements

- Node.js 20 or newer.
- The SQLite adapter uses `better-sqlite3`, which may need a compatible prebuilt binary or native build tools on some platforms.

## Install

```bash
npm install @jetavie/db
```

## Quick start

```js
import { JetavieDB } from '@jetavie/db';

const db = new JetavieDB({
  adapter: 'sqlite',
  path: './database/bot.db'
});

await db.connect();

await db.set('users:628123456789', {
  name: 'Example User',
  premium: false,
  limit: 50
});

await db.update('users:628123456789', { premium: true });
await db.increment('users:628123456789:messages');

console.log(await db.get('users:628123456789'));

await db.close();
```

## Adapters

### SQLite (default)

```js
const db = new JetavieDB({ path: './database/bot.db' });
```

### JSON

```js
const db = new JetavieDB({
  adapter: 'json',
  path: './database/bot.json'
});
```

### Memory

```js
const db = new JetavieDB({ adapter: 'memory' });
```

Memory data is lost when the process exits. SQLite is recommended for persistent bot data. JSON is intended for lightweight, single-process workloads.

## API

| Method | Description |
| --- | --- |
| `connect()` | Open and initialize the database |
| `get(key)` | Get a value; returns `null` when missing or expired |
| `set(key, value, options?)` | Store a JSON-compatible value |
| `has(key)` | Check whether a non-expired key exists |
| `delete(key)` | Delete a key |
| `update(key, patch)` | Shallow-merge an object into the existing object |
| `increment(key, amount?)` | Atomically increase a numeric value |
| `decrement(key, amount?)` | Atomically decrease a numeric value |
| `batch(operations)` | Apply a group of operations atomically |
| `transaction(operations)` | Alias for an atomic operation-list transaction |
| `all(prefix?)` | Get all values, optionally filtered by key prefix |
| `clear(prefix?)` | Delete all values, optionally filtered by key prefix |
| `collection(name)` | Create a namespaced collection |
| `close()` | Close the database |

### TTL

TTL is specified in milliseconds and must be greater than zero.

```js
await db.set('cache:weather', { temperature: 28 }, { ttl: 60_000 });
```

Expired values are treated as missing by `get()` and `has()`.

### Collections

```js
const users = db.collection('users');

await users.set('628123456789', { premium: true, limit: 100 });
await users.increment('628123456789:messages');

console.log(await users.all());
```

Collections namespace keys internally using the `name:` prefix. Their `all()` method returns IDs without the collection prefix. Collections also expose `increment()`, `decrement()`, `batch()`, and `transaction()`.

## Atomic operations and transactions

A batch is an array of operations. The entire batch succeeds or is rolled back. Supported operation types are `set`, `delete`, `increment`, `decrement`, and `update`. The returned array contains one result per operation, in the same order.

```js
const results = await db.transaction([
  { type: 'set', key: 'orders:1001', value: { status: 'created' } },
  { type: 'increment', key: 'stats:orders', amount: 1 },
  { type: 'update', key: 'users:628123', patch: { lastOrder: '1001' } }
]);
```

`transaction(operations)` is an alias for `batch(operations)`. It is an operation-list transaction, not an async callback transaction. SQLite runs batches inside an immediate SQLite transaction. JSON serializes batches within one adapter instance and replaces the data file after a successful batch; it is not safe for multiple processes sharing one JSON file. Memory batches are atomic within one process.

## Telegram and WhatsApp bot usage

Use separate files when you want bots to have independent data:

```js
const telegramDB = new JetavieDB({ path: './data/telegram.db' });
const whatsappDB = new JetavieDB({ path: './data/whatsapp.db' });

await Promise.all([telegramDB.connect(), whatsappDB.connect()]);
```

For Baileys, use the WhatsApp JID as a key. For Telegram, use the numeric Telegram user or chat ID as a key. Keep authentication credentials and session material protected; this package is intended for application data, not as a replacement for the WhatsApp/Telegram authentication storage mechanism.

## Important notes

- Values must be JSON-compatible: strings, finite numbers, booleans, null, arrays, and plain objects. Functions, `undefined`, BigInt, circular references, sparse arrays, and class instances are rejected.
- `update()` is a shallow merge, not a deep merge.
- SQLite atomic operations are protected by SQLite transactions. JSON and Memory atomicity applies only to one adapter instance; it does not coordinate separate processes or instances.
- SQLite uses WAL mode and a configurable busy timeout for writable databases. Keep the database file on a local persistent filesystem.
- Always close the database gracefully when your application shuts down.
- Do not open the same JSON file from multiple processes. Use SQLite when concurrent processes need to access the same database.

## Development

```bash
npm install
npm test
```

See [ROADMAP.md](./ROADMAP.md) for the stability plan and v1.0.0 release gates.

## License

MIT
