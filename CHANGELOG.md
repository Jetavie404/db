# Changelog

All notable changes to this project will be documented in this file.

## Unreleased

- Harden SQLite online backup against source-path aliases, including symlinks and hard links.
- Extend regression coverage for backup safety, JSON write-queue ordering, acknowledged writes after abrupt process exit, interrupted temporary snapshots, and atomic-rename failure recovery.
- Add a runnable basic example and an opt-in adapter benchmark harness.
- Keep JSON single-instance write guarantees explicit; cross-process file locking is not implemented.

## 0.1.0

- Initial public development release.
