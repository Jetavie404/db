# Jetavie DB Roadmap

Roadmap resmi pengembangan `@jetavie/db`. Item hanya ditandai selesai setelah implementasi, dokumentasi, dan pengujiannya tersedia.

## Phase 1 — Core Foundation
- [x] Local-first API: connect, close, get, set, has, delete, update, all, clear.
- [x] SQLite sebagai adapter persistent utama.
- [x] JSON adapter untuk kebutuhan ringan.
- [x] Memory adapter untuk test dan data sementara.
- [x] Validasi key, TTL, dan nilai JSON-compatible.
- [x] TypeScript declarations dasar.
- [ ] Audit lifecycle: reconnect, close berulang, error saat connect, dan penggunaan setelah close.
- [ ] Full CI matrix Node.js 20/22/24 hijau pada commit terbaru.

## Phase 2 — Data Operations
- [x] Collection API dan namespace key.
- [x] Increment/decrement dengan operasi atomik pada SQLite.
- [x] Atomic update dan operation-list transaction.
- [x] Batch operations: set, delete, increment, decrement, update.
- [x] Rollback batch ketika salah satu operasi gagal.
- [x] TTL dan expiry handling.
- [ ] Push, pull, dan operasi array dengan semantics yang jelas.
- [ ] Query/filter/find dengan batasan performa terdokumentasi.
- [ ] Pagination dan sorting.
- [ ] Conditional update / compare-and-set.

## Phase 3 — Reliability & Data Safety
- [x] SQLite WAL, busy timeout, dan immediate transaction untuk batch.
- [x] JSON batch queue, temporary file replacement, dan isolasi pembacaan dalam satu adapter instance.
- [ ] JSON recovery, fsync strategy, dan file locking lintas proses (atau tegaskan batas single-process).
- [ ] Backup dan restore API yang aman.
- [ ] Export/import dengan validasi dan format version.
- [ ] Schema versioning dan migrations.
- [ ] Error classes stabil dengan error code yang terdokumentasi.
- [ ] Uji crash/reopen, file corrupt, disk full, permission error, dan SQLite busy.
- [ ] Audit keamanan path, key, serialisasi, dan data corruption.

## Phase 4 — Adapter & Compatibility
- [ ] Dokumentasikan kontrak custom adapter dan uji adapter conformance.
- [ ] Audit read-only mode untuk semua operasi mutasi.
- [ ] Uji SQLite in-memory, file-based, dan concurrent connection.
- [ ] Uji JSON file compatibility dan recovery.
- [ ] Tentukan dukungan Node.js LTS dan native dependency support matrix.
- [ ] Evaluasi CommonJS hanya bila tidak mengorbankan ESM API.

## Phase 5 — Bot Integrations
- [ ] Contoh integrasi Telegram Bot API.
- [ ] Contoh integrasi WhatsApp dengan Baileys.
- [ ] Helper penyimpanan user, group, chat, premium, dan limit.
- [ ] Contoh multi-bot dengan database terpisah.
- [ ] Dokumentasi VPS, Docker, dan hosting dengan persistent disk.
- [ ] Panduan backup database bot dan graceful shutdown.

## Phase 6 — Developer Experience
- [ ] README final dan API reference lengkap.
- [ ] TypeScript generics dan compile-time tests.
- [ ] Contoh project runnable.
- [ ] Bot tester / CLI untuk memeriksa adapter dan database.
- [ ] Debug logging opsional dan hooks.
- [ ] Benchmark realistis untuk SQLite, JSON, dan Memory.
- [ ] Package contents audit dan `npm pack` test.
- [ ] Reproducible install dengan lockfile untuk development/CI.
- [ ] Changelog dan migration guide.

## Phase 7 — Release 1.0.0
- [ ] Seluruh critical/high priority issue ditutup.
- [ ] Semua adapter lulus contract test yang sama.
- [ ] Seluruh CI matrix Node.js yang didukung hijau dari commit final.
- [ ] Unit, integration, regression, concurrency, and failure-path tests memadai.
- [ ] TypeScript declarations cocok dengan runtime API.
- [ ] README, API docs, examples, and limitations lengkap.
- [ ] Clean install dan package smoke test berhasil dari hasil `npm pack`.
- [ ] Tidak ada API publik penting yang berubah tanpa migration note.
- [ ] Version, changelog, license, npm metadata, dan release workflow diaudit.
- [ ] Uji penggunaan nyata pada bot Telegram dan WhatsApp sebelum tag v1.0.0.

## Prinsip stabilitas
- SQLite adalah rekomendasi untuk aplikasi persisten dan akses multi-connection/process.
- JSON dan Memory hanya menjanjikan atomicity dalam satu adapter instance; jangan klaim multi-process safety.
- Jangan menandai fitur selesai hanya karena kodenya ada; test dan dokumentasi wajib ada.
- Hindari breaking change setelah API v1.0.0 dirilis.
- Jangan merilis v1.0.0 hanya karena semua fitur sudah dibuat. Release harus melewati seluruh quality gate di atas.


**TTL behavior:** Expired values are treated as absent by `get()`, `has()`, and `delete()`. Deleting an expired key returns `false`, consistently across adapters. Expired rows may be physically cleaned up during later reads or scans.


## Export & Import

Create a portable, versioned snapshot of the current live key/value data:

```js
const snapshot = await db.export();
await db.close();

// On another database instance:
await target.connect();
await target.import(snapshot); // merge (default)
await target.import(snapshot, { mode: 'replace' }); // replace existing keys
```

Snapshots use the `@jetavie/db` format, version `1`. Import validates the complete snapshot before writing. The import is applied as one adapter batch; adapters without atomic batch support reject the operation. Export includes live values only: expired entries are omitted and remaining TTL durations are not preserved. Use SQLite's native backup tooling for a full database-file backup, including database-level metadata.
