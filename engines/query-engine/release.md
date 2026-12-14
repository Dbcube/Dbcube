# query-engine v2.1.3

**Raw SQL accepts both `?` and `$1` placeholders on every database.** And the
engine no longer prints its bulk-insert banner to your application's output.

## What was wrong

- **`db.raw()` with `?` failed on PostgreSQL.** Since the PostgreSQL engine moved
  to `tokio-postgres`, raw SQL reached the server untouched, and PostgreSQL only
  understands `$1, $2…`. So `db.raw('SELECT * FROM users WHERE id = ?', [1])`,
  the style shown in the `raw()` docs, failed. MySQL and SQLite had the mirror
  problem with `$1`.
- **Bulk inserts printed a `TURBO INSERT` banner** to stdout on every call,
  mixing engine diagnostics into your application's logs.

## What v2.1.3 does

- **Placeholders are rewritten to each database's native style** before the
  query runs, for raw queries and for raw statements inside a transaction:
  - PostgreSQL: when a query has no `$n` and as many `?` as parameters, each
    `?` becomes `$1`, `$2`… The jsonb operators `?|` and `?&` are left alone,
    and so is a bare jsonb `?` in a query without parameters.
  - MySQL and SQLite: when a query has no `?` and uses `$n`, each `$n` becomes
    `?` and the parameters are reordered and repeated by index, so
    `$2 … $1 … $1` works exactly as on PostgreSQL.
  - Text inside quotes, `$tag$…$tag$` strings and comments is never touched. If
    anything does not add up, the SQL is passed through unchanged and the
    database reports the real error.
- **Engine diagnostics are verbose-only.** The `TURBO INSERT` messages are
  printed only with verbose logging enabled.

Queries that already used each database's native style behave exactly as
before. v2.1.3 also includes everything in v2.1.2: connections opened on demand,
replaced when the server closes them and closed when idle.

## Binaries available

### Latest

| Platform | Download |
|---|---|
| Windows x64 | [query-engine-v2.1.3-windows-x64.zip](https://github.com/Dbcube/binaries/releases/download/query-engine/query-engine-v2.1.3-windows-x64.zip) |
| Linux x64 | [query-engine-v2.1.3-linux-x64.zip](https://github.com/Dbcube/binaries/releases/download/query-engine/query-engine-v2.1.3-linux-x64.zip) |
| macOS x64 (Intel) | [query-engine-v2.1.3-macos-x64.zip](https://github.com/Dbcube/binaries/releases/download/query-engine/query-engine-v2.1.3-macos-x64.zip) |
| macOS arm64 (Apple Silicon) | [query-engine-v2.1.3-macos-arm64.zip](https://github.com/Dbcube/binaries/releases/download/query-engine/query-engine-v2.1.3-macos-arm64.zip) |

Each ZIP carries three artifacts: the standalone executable (versioned), the
embedded FFI library and the napi addon (both unversioned — the loader resolves
them by fixed name).

## Install / update

The correct binary for your platform is fetched automatically on first use, or
explicitly:

```bash
dbcube update                             # latest engines
dbcube run download query-engine v2.1.3   # a specific version
```

## Compatibility

- Node.js 18+ · Windows x64, Linux x64, macOS x64 & arm64.
- Works with MySQL, PostgreSQL, SQLite, MongoDB and Turso — local or cloud (TLS).
- Backward-compatible with v2.1.2. No configuration changes.

## Checksums (SHA-256)

```
9265f4787638cf61a20409444ad486e7a2b2653c5750082d441f8754620fbb57  query-engine-v2.1.3-windows-x64.zip
d66cf98a694f0ca23d35800316258fc1b2a95c3ee17b163ce7a5e5c13ebb7fef  query-engine-v2.1.3-linux-x64.zip
8f8817a5acab60ab018817fd5aa929805727e36bc044650539de2faa281abfdd  query-engine-v2.1.3-macos-x64.zip
94fb14869e8560e4608c1448fec0126cccd9f32882c4c1aacf2d126e724c968f  query-engine-v2.1.3-macos-arm64.zip
```
