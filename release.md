# query-engine v2.1.2

**Connections on demand.** The engine no longer opens a fixed set of database
connections at startup and holds them forever. It opens a connection when a
query needs one, reuses it, replaces it if the database or the network closes
it, and closes it once it has been idle. A process with no traffic now holds
**zero** connections.

## What was wrong

On PostgreSQL the engine opened `maxConnections` (5 by default) shared
connections the moment it connected, kept them alive with a periodic ping, and
never replaced them:

- **A dead connection stayed in the pool.** If the server, a proxy or the
  network closed one of them, every query routed to it failed with
  `connection closed` until the process restarted. Each restart left the old
  sessions behind on the server, which is how a single small API ended up
  exhausting `max_connections`.
- **`minConnections`, `idleTimeoutMs` and `acquireTimeoutMs` were ignored** on
  PostgreSQL. Only `maxConnections` had any effect.
- The transaction pool never closed idle connections either.

## What v2.1.2 does

All engines:

- **`minConnections` now defaults to `0`** (was 2; SQLite 1) and
  **`idleTimeoutMs` to `60000`** (was one hour). Nothing is kept warm.
- `idleTimeoutMs` is always kept below `sessionIdleTimeoutMs`, so the engine
  closes an idle connection cleanly before the server reaps it.

PostgreSQL:

- **Shared connections are opened on demand.** The engine reuses a free
  connection and opens another only when every open one is busy, up to
  `maxConnections`. Concurrency is unchanged (12 concurrent queries on 3
  connections: 2.0 s before, 2.0 s now).
- **Closed connections are replaced** on the next query, with no restart.
- **Idle connections are closed** after `idleTimeoutMs`, in both the shared
  pool and the transaction pool. The keep-alive ping is gone.
- `minConnections` and `acquireTimeoutMs` are honoured.
- **TCP keepalive** (30 s idle, 10 s interval, 3 retries) detects a dead
  server or network in about a minute instead of two hours.
- **`application_name` from the URL is respected.** With
  `?application_name=my-api` the connections show up as `my-api` and
  `my-api-tx` in `pg_stat_activity`; without it, `dbcube` and `dbcube-tx` as
  before.

MySQL and SQLite get the new defaults through their pools. MongoDB applies
`minConnections`, `maxConnections` and `idleTimeoutMs` to the driver's pool.

## Configuring it

No change is required. To tune it, use the `pool` section of a database in
`dbcube.config.js`:

```js
main: {
  type: "postgres",
  config: { URL: process.env.DATABASE_URL },
  pool: {
    maxConnections: 3,      // upper bound per pool
    minConnections: 0,      // kept open while idle (default 0)
    idleTimeoutMs: 60000,   // close after this long unused (default 60000)
  },
},
```

## Binaries available

### Latest

| Platform | Download |
|---|---|
| Windows x64 | [query-engine-v2.1.2-windows-x64.zip](https://github.com/Dbcube/binaries/releases/download/query-engine/query-engine-v2.1.2-windows-x64.zip) |
| Linux x64 | [query-engine-v2.1.2-linux-x64.zip](https://github.com/Dbcube/binaries/releases/download/query-engine/query-engine-v2.1.2-linux-x64.zip) |
| macOS x64 (Intel) | [query-engine-v2.1.2-macos-x64.zip](https://github.com/Dbcube/binaries/releases/download/query-engine/query-engine-v2.1.2-macos-x64.zip) |
| macOS arm64 (Apple Silicon) | [query-engine-v2.1.2-macos-arm64.zip](https://github.com/Dbcube/binaries/releases/download/query-engine/query-engine-v2.1.2-macos-arm64.zip) |

Each ZIP carries three artifacts: the standalone executable (versioned), the
embedded FFI library and the napi addon (both unversioned — the loader resolves
them by fixed name).

## Install / update

The correct binary for your platform is fetched automatically on first use, or
explicitly:

```bash
dbcube update                             # latest engines
dbcube run download query-engine v2.1.2   # a specific version
```

## Compatibility

- Node.js 18+ · Windows x64, Linux x64, macOS x64 & arm64.
- Works with MySQL, PostgreSQL, SQLite, MongoDB and Turso — local or cloud (TLS).
- Backward-compatible with v2.1.1. If you relied on connections being kept warm,
  set `minConnections` explicitly.

## Checksums (SHA-256)

```
885846702e25339bda915f7745e26789248574147050db0cd683150f0ff37e31  query-engine-v2.1.2-windows-x64.zip
e9dd7156e57a56bd012280a4b341666f907ef0a54436f29228ff9bf5bf4f393c  query-engine-v2.1.2-linux-x64.zip
8f650573bdd31296fbecfff8670727d9bd429eff23ee6b87450684990b63f479  query-engine-v2.1.2-macos-x64.zip
6c69ac759087988eec32f5fe10158c3ff2bfc0900570632140e0dd844e6e8c23  query-engine-v2.1.2-macos-arm64.zip
```
