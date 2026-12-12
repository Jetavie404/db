# Jetavie DB Roadmap

Roadmap pengembangan `@jetavie/db`. Item hanya ditandai selesai jika implementasi dan pengujiannya tersedia.

## Phase 1 — Core Foundation
- [x] Konsep local-first: database berjalan di mesin Node.js.
- [x] API inti: connect, close, get, set, has, delete, update, all, clear.
- [x] Adapter SQLite sebagai penyimpanan utama.
- [x] Adapter JSON untuk penyimpanan sederhana.
- [x] Adapter Memory untuk testing dan data sementara.
- [x] TypeScript declarations dasar.
- [ ] Unit tests dan CI pada Node.js LTS: validasi penuh menunggu matrix terbaru hijau.

## Phase 2 — Data Operations
- [x] Collection API untuk namespace users, groups, chats, settings, dan kategori lain.
- [x] Increment dan decrement dasar.
- [x] Atomic increment dan update pada setiap adapter dalam batas concurrency adapter.\n- [x] Batch operations dengan rollback saat operasi gagal.\n- [x] Operation-list transaction API.
- [ ] Push, pull, dan operasi array.
- [ ] Query/filter/find dengan dokumentasi batasan performa.
- [x] TTL dan pembersihan data kedaluwarsa saat akses/scan.
- [ ] Pagination dan sorting.

## Phase 3 — Reliability
- [x] SQLite immediate transactions dan batch operations.
- [x] JSON batch serialized per adapter instance dan file replacement via temporary file.\n- [ ] JSON recovery dan file locking lintas proses (belum mendukung multi-process).
- [x] SQLite WAL mode dan busy timeout dasar.
- [ ] Backup, restore, export, dan import.
- [ ] Schema versioning dan migrations.
- [x] Validasi nilai JSON, key, dan TTL dasar.
- [ ] Error classes khusus dan penanganan korupsi data.

## Phase 4 — Bot Integrations
- [ ] Contoh integrasi Telegram Bot API.
- [ ] Contoh integrasi WhatsApp dengan Baileys.
- [ ] Helper penyimpanan user, group, chat, premium, dan limit.
- [ ] Multi-bot / multi-instance dengan database terpisah.
- [ ] Dokumentasi VPS, Docker, dan hosting dengan persistent disk.

## Phase 5 — Developer Experience
- [x] README dasar dan contoh penggunaan.
- [ ] API reference lengkap.
- [ ] TypeScript generics dan tipe adapter yang lebih presisi.
- [ ] ESM dan kompatibilitas CommonJS bila layak.
- [ ] Debug logging yang bisa dinonaktifkan.
- [ ] Benchmark realistis untuk SQLite, JSON, dan Memory.
- [ ] Contoh project dan bot tester.
- [ ] Release workflow, changelog, semantic versioning, dan npm publish.

## Phase 6 — Advanced / Optional
- [ ] Custom adapter interface untuk backend buatan pengguna.
- [ ] Encryption at rest dengan desain pengelolaan kunci yang aman.
- [ ] Read-only mode: perlu audit dan test khusus.
- [ ] Observability hooks dan statistik operasi.
- [ ] Adapter tambahan hanya jika ada kebutuhan nyata.

## Prinsip desain
- Tidak membutuhkan database hosting atau server eksternal untuk mode lokal.
- SQLite menjadi pilihan utama untuk data persisten; JSON untuk kebutuhan ringan; Memory untuk testing.
- Jangan mengklaim dukungan multi-process atau high-concurrency tanpa pengujian khusus.
- Jangan menyimpan kredensial sensitif atau isi sesi autentikasi mentah tanpa proteksi dan dokumentasi yang jelas.
- Perubahan API harus disertai tests, dokumentasi, dan catatan migrasi.
