# @jetavie/db

Local-first database toolkit for Node.js applications, including Telegram bots, WhatsApp bots (Baileys), and regular Node.js projects.

> **Status:** early development (0.1.0). The API and storage format may change before the first stable release.

## Why @jetavie/db?

Use a local database file without setting up MongoDB, MySQL, Firebase, or a separate database server.

- **SQLite** — recommended persistent storage.
- **JSON** — simple file-based storage.
- **Memory** — temporary storage for tests and development.

The database lives on the machine where your Node.js process runs. On VPS or hosting platforms, use persistent disk storage; an ephemeral filesystem can be reset during redeployments.

## Requirements

- Node.js 20 or newer.
- SQLite adapter uses `better-sqlite3`, which may require a compatible prebuilt binary or native build tools on some platforms.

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

const user = await db.get('users:628123456789');
console.log(user);

await db.update('users:628123456789', { premium: true });
await db.increment('users:628123456789:messages');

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

Memory data is lost when the process exits. JSON is intended for lightweight workloads; SQLite is the recommended choice for persistent bot data.

## API

| Method | Description |
| --- | --- |
| `connect()` | Open and initialize the database |
| `get(key)` | Get a value; returns `null` when missing or expired |
| `set(key, value, options?)` | Store a JSON-compatible value |
| `has(key)` | Check whether a non-expired key exists |
| `delete(key)` | Delete a key |
| `update(key, patch)` | Shallow-merge an object into the existing object |
| `increment(key, amount?)` | Increase a numeric value |
| `decrement(key, amount?)` | Decrease a numeric value |\n| `batch(operations)` | Apply a group of operations atomically |\n| `transaction(operations)` | Alias for an atomic operation-list transaction |
| `all(prefix?)` | Get all values, optionally filtered by key prefix |
| `clear(prefix?)` | Delete all values, optionally filtered by key prefix |
| `collection(name)` | Create a namespaced collection |
| `close()` | Close the database |

### TTL

TTL is specified in milliseconds and must be greater than zero.

```js
await db.set('cache:weather', { temperature: 28 }, { ttl: 60_000 });
```

Expired values are treated as missing by `get()` and `has()`. Expired records are cleaned when accessed or scanned.

### Collections

```js
const users = db.collection('users');

await users.set('628123456789', { premium: true, limit: 100 });
const user = await users.get('628123456789');
await users.update('628123456789', { limit: 200 });

console.log(await users.all());
// { '628123456789': { premium: true, limit: 200 } }
```

Collections namespace keys internally using the `name:` prefix. Their `all()` method returns IDs without the collection prefix. Collections also expose `increment()`, `decrement()`, `batch()`, and `transaction()`.

## Telegram and WhatsApp bot usage

Use separate files when you want the bots to have independent data:

```js
const telegramDB = new JetavieDB({ path: './data/telegram.db' });
const whatsappDB = new JetavieDB({ path: './data/whatsapp.db' });

await Promise.all([telegramDB.connect(), whatsappDB.connect()]);
```

For Baileys, use the WhatsApp JID as a key. For Telegram, use the numeric Telegram user or chat ID as a key. Keep authentication credentials and session material protected; this package is currently intended for application data, not as a replacement for the WhatsApp/Telegram authentication storage mechanism.

## Important notes

- Values must be JSON-compatible: strings, finite numbers, booleans, null, arrays, and plain objects. Functions, `undefined`, BigInt, circular references, sparse arrays, and class instances are rejected.
- `update()` is a shallow merge, not a deep merge.
- `increment()` and `update()` are not yet exposed as cross-process atomic operations. Avoid relying on them for concurrent multi-process writes.
- SQLite uses WAL mode for writable databases. Keep the database file on a local persistent filesystem.
- Always close the database gracefully when your application shuts down.
- Do not open the same JSON file from multiple processes. Use SQLite for stronger concurrent access characteristics.

## Development

```bash
npm install
npm test
```

See [ROADMAP.md](./ROADMAP.md) for planned development.

## License

MIT
