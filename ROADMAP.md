# Jetavie DB Roadmap

Roadmap resmi pengembangan `@jetavie/db`. Item hanya ditandai selesai setelah implementasi, dokumentasi, dan pengujiannya tersedia.

## Phase 1 — Core Foundation
- [x] Local-first API: connect, close, get, set, has, delete, update, all, clear.
- [x] SQLite sebagai adapter persistent utama.
- [x] JSON adapter untuk kebutuhan ringan.
- [x] Memory adapter untuk test dan data sementara.
- [x] Validasi key, TTL, dan nilai JSON-compatible.
- [x] TypeScript declarations dasar.
- [x] Audit lifecycle dasar: concurrent connect disatukan, close idempotent, kegagalan connect dibersihkan, reconnect diuji, dan reconnect bersamaan setelah shutdown diserialisasi.
- [x] Audit lifecycle aktif: operasi yang sudah berjalan ditunggu, operasi baru ditolak saat shutdown, nested call berbagi lease, konteks detached kedaluwarsa, reconnect menunggu close, dan close dari dalam operasi ditolak agar tidak deadlock.
- [x] Full CI matrix Node.js 20/22/24 hijau pada commit `1ac88a7501ce`; setiap perubahan setelahnya tetap wajib melewati CI ulang sebelum rilis.

## Phase 2 — Data Operations
- [x] Collection API dan namespace key.
- [x] Increment/decrement dengan operasi atomik pada SQLite.
- [x] Atomic update dan operation-list transaction.
- [x] Batch operations: set, delete, increment, decrement, update.
- [x] Rollback batch ketika salah satu operasi gagal.
- [x] TTL dan expiry handling, termasuk batas timestamp aman, TTL pecahan yang dibulatkan konsisten ke milidetik integer, dan preservasi TTL saat update/increment.
- [ ] Push, pull, dan operasi array dengan semantics yang jelas.
- [ ] Query/filter/find dengan batasan performa terdokumentasi.
- [ ] Pagination dan sorting.
- [ ] Conditional update / compare-and-set.

## Phase 3 — Reliability & Data Safety
- [x] SQLite WAL, busy timeout, dan immediate transaction untuk batch.
- [x] SQLite `all()` memakai iterator agar tidak menampung seluruh row mentah sekaligus; expired rows dibersihkan langsung lewat SQL sebelum scan.
- [x] SQLite `has()` membersihkan metadata key yang sudah kedaluwarsa secara konsisten dengan `get()`.
- [x] Validasi opsi busy timeout dan uji lock contention hingga `SQLITE_BUSY` sesuai timeout.
- [x] JSON batch queue, temporary file replacement, dan isolasi pembacaan dalam satu adapter instance.
- [ ] JSON recovery dan file locking lintas proses (tetap tidak didukung; multi-process writer harus memakai SQLite).
- [x] JSON write menggunakan temporary file unik, file fsync, atomic rename, dan cleanup saat gagal (single-instance queue; directory fsync belum dijamin).
- [x] SQLite online backup API dengan snapshot file penuh dan pengujian restore melalui koneksi baru.
- [ ] Restore helper terkelola dengan prosedur aman saat koneksi aktif.
- [x] Portable export/import dengan validasi snapshot dan format version (data live; TTL tidak dipertahankan).
- [ ] Schema versioning dan migrations.
- [x] Error classes stabil untuk lifecycle, read-only, dan unsupported atomic batch dengan error code terdokumentasi.
- [x] Uji simulated JSON persistence failure, rollback state, dan pemulihan write queue.
- [x] Uji retry JSON connect setelah file korup diperbaiki dan setelah kegagalan inisialisasi filesystem.
- [x] Uji penolakan record JSON dengan field value hilang, bentuk record salah, serta expiry metadata nol, negatif, pecahan, bukan integer, di luar safe integer, atau bertipe salah.
- [x] Deteksi nilai SQLite rusak dan expiry metadata tidak valid dengan `DB_CORRUPT_DATABASE`.
- [x] Validasi expiry metadata JSON sebagai integer milidetik positif yang aman; record rusak ditolak saat connect, termasuk timestamp di luar safe integer dan tipe data yang salah.
- [x] Uji SQLite busy timeout dan retry connect setelah inisialisasi gagal.
- [x] Uji subprocess yang keluar mendadak setelah write JSON terkonfirmasi; file dapat dibuka kembali dengan data terakhir yang sudah commit.\n- [x] Uji orphan partial temp snapshot saat startup; database mempertahankan snapshot terakhir yang committed.
- [x] Uji kegagalan atomic rename nyata: temp file dibersihkan, state di-rollback, dan write queue pulih.
- [ ] Uji disk full dan permission error (butuh fault-injection/filesystem environment khusus).
- [x] Validasi serialisasi menolak accessor, symbol key, properti non-enumerable, properti tambahan array, sparse array, dan array subclass agar tidak ada data yang hilang diam-diam atau getter yang dieksekusi.
- [x] Import snapshot menerapkan validasi descriptor yang sama sebelum enumerasi data; regression test memastikan getter tidak pernah dijalankan.
- [x] Audit keamanan backup SQLite terhadap path alias, symlink, dan hard link; cakupan path/key/serialisasi/data corruption terus diperluas.

## Phase 4 — Adapter & Compatibility
- [x] Dokumentasikan kontrak CRUD/batch custom adapter dan tambahkan fixture conformance untuk lifecycle, CRUD, batch, rollback, serta propagasi error.
- [x] Validasi method wajib custom adapter saat constructor dan uji pesan error untuk method yang hilang.
- [x] Uji fallback custom adapter untuk update/increment; dokumentasikan bahwa fallback read-modify-write tidak atomik dan tidak menjamin preservasi TTL.
- [x] Audit read-only mode untuk semua operasi mutasi dan penolakan opsi SQLite-only pada adapter lain.
- [x] Uji SQLite file-based dan concurrent connection.
- [x] Tambahkan cakupan SQLite in-memory dan deteksi nilai SQLite yang korup dengan typed error.
- [x] Cegah beberapa connect() membuat inisialisasi adapter ganda setelah close() yang sedang berjalan.
- [x] Uji kegagalan inisialisasi SQLite `fileMustExist` dan retry setelah file tersedia.
- [ ] Tambahkan pengujian permission dan disk penuh (butuh environment filesystem khusus).
- [x] Uji JSON TTL persistence setelah close/reconnect; pengujian recovery file dan file locking lintas proses masih terbuka.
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
- [x] TypeScript public API compile-time checks dijalankan di CI dengan TypeScript strict mode.
- [x] Contoh project runnable dasar untuk SQLite dan lifecycle.
- [ ] Bot tester / CLI untuk memeriksa adapter dan database.
- [ ] Debug logging opsional dan hooks.
- [x] Harness benchmark SQLite, JSON, dan Memory tersedia; angka wajib diukur pada environment target dan bukan klaim performa universal.
- [x] Package contents audit, `npm pack --dry-run`, clean install tarball, dan runtime smoke test di CI.
- [x] Tambahkan package self-reference dan named-export smoke test untuk public entry point.
- [ ] Reproducible install dengan package-lock dan `npm ci` untuk development/CI.
- [x] Changelog awal tersedia; migration guide menunggu API mendekati stabil.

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

## Input validation hardening
- [x] Reject accessor, symbol, and non-enumerable properties in API option and operation objects before reading values.
- [x] Validate complete batch arrays before iteration; reject sparse entries, accessors, symbols, and non-index properties, including collection batches.

## Constructor and backup input validation
- [x] Validate database constructor and backup options by property descriptors before reading user-controlled values.
