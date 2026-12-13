# Changelog

All notable changes to this project will be documented in this file.

## Unreleased

- Add atomic JSON adapter backups with destination-alias protection and independent snapshots.
- Add regression coverage for JSON backup restoration and source-path alias rejection.
- Harden SQLite online backup against source-path aliases, including symlinks and hard links.
- Write SQLite backups to a unique sibling file and atomically replace the destination, avoiding writes through destination aliases changed after validation.
- Extend regression coverage for backup safety, JSON write-queue ordering, acknowledged writes after abrupt process exit, interrupted temporary snapshots, and atomic-rename failure recovery.
- Add a runnable basic example and an opt-in adapter benchmark harness.
- Keep JSON single-instance write guarantees explicit; cross-process file locking is not implemented.

## 0.1.0

- Initial public development release.
