# @jetavie/db

Database key-value ringan untuk aplikasi Node.js dan bot. Satu API, tiga adapter: SQLite untuk penyimpanan persisten, JSON untuk kebutuhan sederhana, dan Memory untuk testing atau data sementara.

> Status: pengembangan aktif. API masih berada di versi `0.x`; lakukan pengujian sebelum digunakan untuk data produksi penting.

## Fitur

- API async yang konsisten: `get`, `set`, `has`, `delete`, `update`, `increment`, `decrement`.
- Adapter SQLite, JSON, dan Memory.
- TTL dalam milidetik.
- Collection berbasis prefix.
- Batch dan operation-list transaction dengan rollback atomik pada adapter bawaan.
- Export/import snapshot versi 1.
- Validasi key dan nilai JSON-compatible secara ketat (tanpa getter/setter, symbol, properti tersembunyi, atau properti array non-index).
- ESM dan TypeScript declarations.
- SQLite menggunakan WAL, foreign keys, dan busy timeout.

## Instalasi

Memerlukan Node.js 20 atau lebih baru.

```bash
npm install @jetavie/db
```

SQLite menggunakan native dependency `better-sqlite3`. Pastikan environment memiliki binary prebuild yang cocok atau toolchain untuk membangunnya.

## Mulai cepat

```js
import JetavieDB from '@jetavie/db';

const db = new JetavieDB({
  adapter: 'sqlite',
  path: './database/app.db'
});

await db.connect();

await db.set('user:1001', {
  name: 'Kaishi',
  level: 5
});

const user = await db.get('user:1001');
console.log(user);

await db.close();
```

Panggil `connect()` sebelum operasi database dan `close()` saat aplikasi berhenti. `connect()` dan `close()` aman dipanggil berulang secara berurutan.

## Adapter

### SQLite (default)

```js
const db = new JetavieDB({
  adapter: 'sqlite',
  path: './database/app.db',
  timeout: 5000
});
```

SQLite adalah pilihan utama untuk data persisten. Adapter mengaktifkan WAL dan foreign keys pada mode tulis. Opsi `timeout` mengatur busy timeout dalam milidetik (default 5000, integer aman non-negatif); `readonly: true` membuka database hanya-baca; `fileMustExist: true` mencegah pembuatan file baru. Opsi tersebut hanya berlaku untuk SQLite. Jika koneksi lain menahan write lock melebihi timeout, operasi akan gagal dengan error SQLite `SQLITE_BUSY` dan tidak akan diulang otomatis oleh library.

### JSON

```js
const db = new JetavieDB({
  adapter: 'json',
  path: './database/data.json'
});
```

Penulisan diserialisasi melalui antrean. Setiap write memakai temporary file unik, melakukan flush file (`fsync`), lalu rename secara atomik. Adapter juga mencoba melakukan `fsync` pada direktori tujuan agar perubahan nama file lebih tahan terhadap mati mendadak pada filesystem yang mendukungnya; langkah ini best-effort karena tidak semua platform mengizinkan directory `fsync`. Temporary file dibersihkan jika proses write gagal. Saat dibuka, file JSON dan metadata expiry divalidasi; expiry harus berupa integer milidetik positif yang aman. Jaminan antrean ini berlaku dalam satu instance adapter; belum ada file locking lintas proses, jadi jangan gunakan beberapa proses/instance yang menulis file yang sama secara bersamaan.

### Memory

```js
const db = new JetavieDB({ adapter: 'memory' });
```

Data hanya hidup di memori proses dan hilang ketika proses berakhir. Cocok untuk test dan data sementara.

## API

### `set(key, value, options?)`

Menyimpan nilai JSON-compatible. Object dan array harus berupa struktur biasa dengan properti data enumerable; getter/setter, symbol key, properti non-enumerable, properti tambahan pada array, dan sparse array ditolak agar data tidak berubah diam-diam saat serialisasi. Nilai yang disimpan dipisahkan dari object milik pemanggil, dan hasil `get()` tidak membocorkan referensi internal adapter. Data pada snapshot `import()` juga melewati validasi yang sama sebelum dibaca, sehingga accessor tidak dijalankan dan properti yang tidak didukung ditolak. Opsi TTL menggunakan milidetik, harus positif, dan tidak boleh menghasilkan timestamp kedaluwarsa di luar rentang integer aman JavaScript. Nilai pecahan diperbolehkan dan waktu kedaluwarsa dibulatkan ke atas ke milidetik integer berikutnya agar konsisten di semua adapter.

```js
await db.set('session:abc', { userId: '1001' }, { ttl: 60_000 });
```

### `get(key)`, `has(key)`, `delete(key)`

```js
const value = await db.get('session:abc'); // null jika tidak ada/kedaluwarsa
const exists = await db.has('session:abc');
const deleted = await db.delete('session:abc'); // boolean
```

Nilai yang kedaluwarsa dianggap tidak ada. Menghapus key yang sudah kedaluwarsa menghasilkan `false`. Entry kedaluwarsa dapat dibersihkan secara fisik saat pembacaan atau pemindaian berikutnya.

### `update(key, patch)`

Melakukan shallow merge terhadap object yang tersimpan. Jika nilai sebelumnya bukan object biasa, patch menjadi object baru. Jika key memiliki TTL, `update()` mempertahankan waktu kedaluwarsa semula dan tidak memperpanjang masa hidup data.

```js
await db.set('profile:1', { name: 'A', score: 10 });
await db.update('profile:1', { score: 11 });
```

### `increment(key, amount?)` dan `decrement(key, amount?)`

Mengubah nilai numerik. Nilai yang belum ada dianggap `0`. Pada adapter bawaan, jika key sudah memiliki TTL, increment/decrement mempertahankan waktu kedaluwarsa semula. Custom adapter perlu mengimplementasikan method `increment()` sendiri untuk menjamin preservasi TTL.

```js
await db.increment('counter', 1);
await db.decrement('counter', 2);
```

### `all(prefix?)` dan `clear(prefix?)`

```js
const everything = await db.all();
const users = await db.all('user:');
await db.clear('session:'); // hapus hanya key dengan prefix session:
```

### Collections

Collection menambahkan prefix `<nama>:` secara otomatis.

```js
const users = db.collection('users');
await users.set('1001', { name: 'Example' });
console.log(await users.get('1001'));
console.log(await users.all()); // key ditampilkan tanpa prefix collection
await users.clear();
```

Collection menyediakan `get`, `set`, `has`, `delete`, `update`, `increment`, `decrement`, `batch`, `transaction`, `all`, dan `clear`.

### Batch dan transaction

Keduanya menerima daftar operasi, bukan callback async. Operasi yang didukung: `set`, `delete`, `increment`, `decrement`, dan `update`.

```js
await db.batch([
  { type: 'set', key: 'coins:1', value: 100 },
  { type: 'increment', key: 'coins:1', amount: 25 },
  { type: 'update', key: 'user:1', patch: { active: true } }
]);

// transaction() adalah alias operation-list batch.
await db.transaction([
  { type: 'decrement', key: 'coins:1', amount: 10 },
  { type: 'set', key: 'logs:last', value: 'purchase' }
]);
```

Adapter bawaan menjalankan batch secara atomik dan mengembalikan hasil tiap operasi sesuai urutannya. Jika operasi gagal, perubahan dalam batch dibatalkan. Custom adapter harus menyediakan `batch()` untuk mendukung fitur ini.

### Database backup

JetavieDB mendukung backup penuh untuk adapter SQLite dan JSON. SQLite menggunakan Backup API dari `better-sqlite3` dan menghasilkan file database mandiri. JSON menyalin snapshot file database ke file tujuan melalui temporary file, `fsync`, lalu atomic rename agar file tujuan tidak tertinggal dalam kondisi setengah tertulis.

```js
await db.connect();

const result = await db.backup('./backups/app.db', {
  progress({ totalPages, remainingPages }) {
    console.log(`Backup: ${totalPages - remainingPages}/${totalPages} pages`);
    return 100;
  }
});

console.log('Backup selesai:', result);
```

Folder tujuan dibuat otomatis. Jika file tujuan sudah ada, backup akan menggantinya. Tujuan tidak boleh sama dengan file database sumber atau alias symlink/hard link-nya. Backup SQLite dapat berjalan saat koneksi tetap digunakan. Untuk konsistensi terbaik saat ada banyak koneksi, hindari mutasi dari koneksi lain selama backup berlangsung.

Untuk adapter JSON, panggil API yang sama tanpa opsi khusus:

```js
const result = await db.backup('./backups/app.json');
console.log(`JSON backup selesai: ${result.bytes} bytes`);
```

JSON backup menunggu antrean write pada instance tersebut sebelum menyalin file. Adapter Memory belum mendukung backup file.

API ini membuat backup file SQLite penuh, berbeda dari portable `export()` yang hanya membawa data aktif dan tidak mempertahankan TTL.

## Export dan import

```js
const snapshot = await db.export();

await anotherDb.connect();
await anotherDb.import(snapshot); // merge (default)
await anotherDb.import(snapshot, { mode: 'replace' });
```

Snapshot memakai format `@jetavie/db`, versi `1`. Import memvalidasi data sebelum menulis dan menerapkan operasi melalui satu batch. Mode `merge` mempertahankan key yang tidak ada di snapshot; mode `replace` menghapus key lama yang tidak ada di snapshot.

Snapshot hanya berisi data yang masih aktif. Entry kedaluwarsa tidak disertakan dan sisa durasi TTL tidak dipertahankan. Ini bukan backup file SQLite secara penuh.

## Lifecycle

```js
await db.connect();

try {
  // operasi database
} finally {
  await db.close();
}
```

Saat `close()` dipanggil, database berhenti menerima operasi baru dan menunggu operasi yang sudah berjalan sampai selesai sebelum adapter ditutup. Operasi baru selama proses shutdown akan ditolak dengan `DB_NOT_CONNECTED`. Jika `connect()` dipanggil ketika shutdown sedang berlangsung, pemanggilan tersebut menunggu proses penutupan selesai sebelum membuka koneksi kembali.

Pola ini mencegah adapter ditutup di tengah proses baca/tulis yang sedang berjalan. Memanggil `close()` atau mencoba `connect()` kembali dari dalam operasi database yang sedang ditunggu shutdown akan ditolak agar tidak terjadi deadlock. Tetap panggil `close()` saat aplikasi berhenti agar resource SQLite dan antrean penulisan JSON ditutup dengan benar.

## TypeScript

Package menyertakan deklarasi TypeScript melalui `src/index.d.ts`.

```ts
import JetavieDB from '@jetavie/db';

const db = new JetavieDB({ adapter: 'sqlite' });
await db.connect();

const count = await db.increment('visits');
await db.close();
```

## Error handling

Lifecycle and adapter capability errors expose stable classes and machine-readable codes:

```js
import {
  JetavieDB,
  NotConnectedError,
  ReadOnlyError,
  UnsupportedOperationError
} from '@jetavie/db';

try {
  await db.get('user:1');
} catch (error) {
  if (error instanceof NotConnectedError) {
    console.error(error.code); // DB_NOT_CONNECTED
  }
}
```

Available codes:

- `DB_NOT_CONNECTED`: operation called before connecting or after closing.
- `DB_READ_ONLY`: a write was attempted through a read-only SQLite connection.
- `DB_UNSUPPORTED_OPERATION`: the selected custom adapter does not implement the requested atomic batch capability.
- `DB_CORRUPT_DATABASE`: a JSON database file is malformed/contains invalid records, or SQLite contains invalid serialized values or expiry metadata. Corrupt data is rejected rather than silently normalized.

Input validation errors remain standard `TypeError` or `RangeError` instances.

## Custom adapter

Anda dapat memberikan object adapter melalui opsi `adapter`. Adapter divalidasi saat constructor dibuat dan harus mengimplementasikan `connect`, `get`, `set`, `has`, `delete`, `all`, `clear`, dan `close`. Method `batch` diperlukan untuk `batch`, `transaction`, dan `import`; tanpa method tersebut operasi tersebut ditolak dengan `DB_UNSUPPORTED_OPERATION`. Implementasi custom bertanggung jawab menjalankan seluruh daftar operasi secara atomik dan mengembalikan hasil dalam urutan yang sama. Jika satu operasi gagal, implementasi custom sebaiknya membatalkan seluruh perubahan sebelum melempar error. Method `update` dan `increment` opsional. Jika tidak disediakan, fallback di level API berupa read-modify-write: hasil dasar tetap tersedia, tetapi tidak menjamin atomicity untuk operasi concurrent dan tidak dapat mempertahankan metadata TTL adapter. Implementasikan kedua method tersebut jika custom adapter membutuhkan atomicity atau preservasi TTL. Lihat `test/reliability.test.js` sebagai contoh kontrak CRUD dan batch.

## Development

```bash
git clone https://github.com/Jetavie404/db.git
cd db
npm install
npm test
```

Lihat [ROADMAP.md](./ROADMAP.md) untuk rencana pengembangan dan quality gate sebelum rilis 1.0.0.

## Contoh dan benchmark

Contoh runnable tersedia di `examples/basic.js`:

```bash
node examples/basic.js
```

Jalankan benchmark indikatif untuk membandingkan operasi dasar antar-adapter:

```bash
npm run benchmark
# atau atur jumlah operasi:
JETAVIE_BENCH_ITERATIONS=5000 npm run benchmark
```

Benchmark melaporkan throughput operasi tulis dan pembacaan serta perubahan RSS proses. Hasil dipengaruhi CPU, filesystem, versi Node.js, dan konfigurasi mesin; jangan gunakan satu hasil benchmark sebagai klaim performa universal. Jalankan beberapa kali pada mesin target dengan data dan beban yang menyerupai aplikasi sebenarnya.

Riwayat perubahan dicatat di [CHANGELOG.md](./CHANGELOG.md).

## License

MIT
