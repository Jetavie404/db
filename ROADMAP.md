# Jetavie DB Roadmap

Roadmap pengembangan `@jetavie/db`. Daftar ini menjadi catatan resmi agar pengembangan berikutnya tetap terarah. Item belum dianggap selesai sebelum implementasi dan pengujiannya tersedia.

## Phase 1 — Core Foundation
- [x] Tentukan konsep local-first: database berjalan di mesin tempat aplikasi Node.js berjalan.
- [ ] API inti: connect, close, get, set, has, delete, update, all, clear.
- [ ] Adapter SQLite sebagai penyimpanan utama.
- [ ] Adapter JSON untuk penyimpanan sederhana.
- [ ] Adapter Memory untuk testing dan data sementara.
- [ ] TypeScript declarations.
- [ ] Unit tests dan CI lint/test pada Node.js LTS.

## Phase 2 — Data Operations
- [ ] Collection API untuk memisahkan users, groups, chats, settings, dan kategori lain.
- [ ] Increment dan decrement yang aman.
- [ ] Push, pull, dan operasi array.
- [ ] Query/filter/find dengan dokumentasi batasan performa.
- [ ] TTL dan pembersihan data kedaluwarsa.
- [ ] Pagination dan sorting.

## Phase 3 — Reliability
- [ ] SQLite transactions dan batch operations.
- [ ] Atomic JSON writes, recovery, dan file locking yang terukur.
- [ ] WAL mode, busy timeout, dan konfigurasi SQLite.
- [ ] Backup, restore, export, dan import.
- [ ] Schema versioning dan migrations.
- [ ] Validasi input, error classes, dan penanganan korupsi data.

## Phase 4 — Bot Integrations
- [ ] Contoh integrasi Telegram Bot API.
- [ ] Contoh integrasi WhatsApp dengan Baileys.
- [ ] Helper penyimpanan user, group, chat, session metadata, premium, dan limit.
- [ ] Multi-bot / multi-instance dengan database terpisah.
- [ ] Dokumentasi penggunaan di VPS, Docker, dan hosting dengan persistent disk.

## Phase 5 — Developer Experience
- [ ] README lengkap dan API reference.
- [ ] TypeScript generics dan tipe adapter.
- [ ] ESM dan kompatibilitas CommonJS bila layak.
- [ ] Debug logging yang bisa dinonaktifkan.
- [ ] Benchmark realistis untuk SQLite, JSON, dan Memory.
- [ ] Contoh project dan bot tester.
- [ ] Release workflow, changelog, semantic versioning, dan npm publish.

## Phase 6 — Advanced / Optional
- [ ] Custom adapter interface untuk backend buatan pengguna.
- [ ] Encryption at rest sebagai opsi dengan desain pengelolaan kunci yang aman.
- [ ] Read-only mode.
- [ ] Observability hooks dan statistik operasi.
- [ ] Adapter tambahan hanya jika ada kebutuhan nyata.

## Prinsip desain
- Tidak membutuhkan database hosting atau server eksternal untuk mode lokal.
- SQLite menjadi pilihan utama untuk data persisten; JSON untuk kebutuhan ringan; Memory untuk testing.
- Jangan mengklaim dukungan multi-process atau high-concurrency tanpa pengujian khusus.
- Jangan menyimpan kredensial sensitif atau isi sesi autentikasi mentah tanpa kebutuhan, proteksi, dan dokumentasi yang jelas.
- Perubahan API harus disertai tests, dokumentasi, dan catatan migrasi.
