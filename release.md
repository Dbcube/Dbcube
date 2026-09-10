# query-engine v2.0.0

**The Data + AI release.** Dbcube stops being only an ORM: a table can now carry
a `vector` column and be searched semantically with the same builder you already
use. This engine is the execution half of that — and it got there without a
single new code path for vectors, because embeddings ride the `raw()` route that
was already there. Shipped alongside it: the connection-resilience work from the
unreleased v1.1.2/v1.1.3 line, now folded in.

## Highlights

- **Vector queries need no special engine support.** Embeddings travel as text
  casts (`$n::text::vector`), so KNN, hybrid `WHERE` + similarity and auto-embed
  all run through the existing prepared-statement path, the same pool and the
  same daemon. Nothing about the classic query path changed.
- **`sessionIdleTimeoutMs` pool option** (default **300000** = 5 min) — the
  database itself terminates a session left idle longer than this. When a client
  dies ungracefully (SIGKILL, OOM, a crashing container), its connections are
  never closed cleanly and the server keeps them as *idle* until its own timeout
  notices — by default, hours. A crash-loop then piles up a fresh batch on every
  restart until the server runs out of connections. This bounds that window.
- **Per-engine, native mapping** — MySQL `wait_timeout`, PostgreSQL
  `idle_session_timeout` (14+), MongoDB `maxIdleTimeMS`. SQLite is a local file
  and is unaffected.
- **Zero impact on live traffic** — PostgreSQL keeps its warm shared connections
  alive with a lightweight keep-alive ping, so the timeout only ever reaps
  orphans; MySQL revalidates a connection before handing it out. Set the option
  to `0` to disable it and keep the server's own defaults.
- **Fixes an over-long MySQL default** — the engine previously pinned MySQL's
  `wait_timeout` to 8 hours on every connection, which made leaked connections
  linger far longer than necessary.

## Configuring it

In `dbcube.config.js`, per database:

```js
app: {
  type: "postgres",
  config: { URL: process.env.DATABASE_URL },
  pool: {
    sessionIdleTimeoutMs: 300000, // 5 min (default). 0 disables.
  },
}
```

The full picture — including why the real cure is a graceful shutdown — is on
[dbcube.dev](https://dbcube.dev/getting-started/configuration).

## Binaries available

### Latest

| Platform | Download |
|---|---|
| Windows x64 | [query-engine-v2.0.0-windows-x64.zip](https://github.com/Dbcube/binaries/releases/download/query-engine/query-engine-v2.0.0-windows-x64.zip) |
| Linux x64 | [query-engine-v2.0.0-linux-x64.zip](https://github.com/Dbcube/binaries/releases/download/query-engine/query-engine-v2.0.0-linux-x64.zip) |
| macOS x64 (Intel) | [query-engine-v2.0.0-macos-x64.zip](https://github.com/Dbcube/binaries/releases/download/query-engine/query-engine-v2.0.0-macos-x64.zip) |
| macOS arm64 (Apple Silicon) | [query-engine-v2.0.0-macos-arm64.zip](https://github.com/Dbcube/binaries/releases/download/query-engine/query-engine-v2.0.0-macos-arm64.zip) |

Each ZIP carries three artifacts: the standalone executable (versioned), the
embedded FFI library and the napi addon (both unversioned — the loader resolves
them by fixed name).

## Install / update

The correct binary for your platform is fetched automatically on first use, or
explicitly:

```bash
dbcube run download query-engine          # latest
dbcube run download query-engine v2.0.0   # a specific version
```

## Compatibility

- Node.js 18+ · Windows x64, Linux x64, macOS x64 & arm64.
- Works with MySQL, PostgreSQL, SQLite, MongoDB and Turso — local or cloud (TLS).
- Vector columns require PostgreSQL with the `pgvector` extension; every other
  engine is unaffected.
- Backward-compatible with v1.1.1: `sessionIdleTimeoutMs` defaults to a safe
  5 minutes and no config change is required.

## Checksums (SHA-256)

```
86b0ea2611783536db4b998632f6bec0bcf30c70bba5b8847179bf31cb150257  query-engine-v2.0.0-windows-x64.zip
a89246eba28198a69f64a2680dca6e07cf224c7b97013ef7443be3df33bf6185  query-engine-v2.0.0-linux-x64.zip
1fd6cb1d27ca2c78aa1f8bcde3ba2caa9ef5f8664aab94181b2a7b6a83f0efe5  query-engine-v2.0.0-macos-x64.zip
8a4a9e309d53f1f1a3e597f006e4e8518445f4903412c9f91347eb24b5354454  query-engine-v2.0.0-macos-arm64.zip
```
