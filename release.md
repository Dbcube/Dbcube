# sqlite-engine v1.0.0

The **sqlite-engine** is DBCube's dedicated SQLite executor for embedded and
local workflows — zero external services, a single file on disk.

## What it does

- Runs DBCube's query plans against a local **SQLite** database file.
- Powers the SQLite path for reads, writes, transactions and raw SQL with the
  same DBCube API you use on every other engine.
- Ideal for prototyping, tests, desktop apps and offline-first workloads.

## Binaries available

### Latest

| Platform | Download |
|---|---|
| Windows x64 | [sqlite-engine-v1.0.0-windows-x64.zip](https://github.com/Dbcube/binaries/releases/download/sqlite-engine/sqlite-engine-v1.0.0-windows-x64.zip) |
| Linux x64 | [sqlite-engine-v1.0.0-linux-x64.zip](https://github.com/Dbcube/binaries/releases/download/sqlite-engine/sqlite-engine-v1.0.0-linux-x64.zip) |
| macOS x64 (Intel) | [sqlite-engine-v1.0.0-macos-x64.zip](https://github.com/Dbcube/binaries/releases/download/sqlite-engine/sqlite-engine-v1.0.0-macos-x64.zip) |
| macOS arm64 (Apple Silicon) | [sqlite-engine-v1.0.0-macos-arm64.zip](https://github.com/Dbcube/binaries/releases/download/sqlite-engine/sqlite-engine-v1.0.0-macos-arm64.zip) |

## Install / update

The correct binary for your platform is fetched automatically, or explicitly:

```bash
dbcube run download sqlite-engine          # latest
dbcube run download sqlite-engine v1.0.0   # a specific version
```

## Compatibility

- Node.js 18+ · Windows x64, Linux x64, macOS x64 & arm64.
- SQLite databases are stored under `.dbcube/` in your project.

## Checksums (SHA-256)

```
85de0f020ff6c03d83a22cc43df03e5e5cb60c496098f4c9d80e8f654ca9fc2d  sqlite-engine-v1.0.0-windows-x64.zip
8a1779f5635c66425f1f16532d57d93350e9cf2792ea1771cde079e9876d96ae  sqlite-engine-v1.0.0-linux-x64.zip
79ef8538898943fe8b7f07fde948baa8cf66f4f32f6ece9c64f004777aed7700  sqlite-engine-v1.0.0-macos-x64.zip
42e6f17dbdfc31f99db3660ca4f77fcc01a51693f8be9667913203d9bdfd8ba3  sqlite-engine-v1.0.0-macos-arm64.zip
```
