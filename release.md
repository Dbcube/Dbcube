# query-engine v2.1.1

**Poolers.** Dbcube now works through a transaction-mode connection pooler —
PgBouncer, Supavisor, the pooled endpoints of Supabase, Neon and dbtrix — which
until now failed on the first query with `prepared statement "s0" already
exists`, and quietly destabilised the pooler itself.

## What was wrong

A pooler in transaction mode hands the same server connection to different
clients between transactions. Two things the engine did are not safe there:

- **Named prepared statements.** Every client numbers its own from `s0`, so the
  name collides with one another client already prepared.
- **`SET idle_session_timeout`.** The setting stuck to a shared server
  connection instead of a private session, and the keep-alive ping could not
  reach that same connection — so pooled connections were killed at exactly the
  timeout. In PgBouncer's log that reads as a stream of
  `server conn crashed? (age=300s)` and `got packet 'E' from server when not
  linked`.

## What v2.1.1 does

In pooler mode the engine runs every statement **unnamed** (one round trip:
parse, bind, describe, execute) and sends parameters in text format with the
type left unspecified, so the server infers each one from context — `uuid`,
`numeric`, `jsonb` and timestamps parse exactly as before. It also stops setting
any session state and stops the keep-alive ping, both of which belong to the
pooler.

Nothing changes for direct connections: they keep the cached prepared statements
and the same speed.

## Turning it on

Either mark the database in `dbcube.config.js`:

```js
main: {
  type: "postgres",
  config: {
    URL: process.env.DATABASE_URL,
    POOLER: true,
  },
}
```

or put `?pgbouncer=true` in the connection string — the same spelling Prisma
uses, so one URL serves both.

If you run the pooler yourself, the better fix is on that side: PgBouncer 1.21+
supports prepared statements in transaction mode with
`max_prepared_statements = 200`. With that set, every client works unchanged and
at full speed.

## Also in this release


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
| Windows x64 | [query-engine-v2.1.1-windows-x64.zip](https://github.com/Dbcube/binaries/releases/download/query-engine/query-engine-v2.1.1-windows-x64.zip) |
| Linux x64 | [query-engine-v2.1.1-linux-x64.zip](https://github.com/Dbcube/binaries/releases/download/query-engine/query-engine-v2.1.1-linux-x64.zip) |
| macOS x64 (Intel) | [query-engine-v2.1.1-macos-x64.zip](https://github.com/Dbcube/binaries/releases/download/query-engine/query-engine-v2.1.1-macos-x64.zip) |
| macOS arm64 (Apple Silicon) | [query-engine-v2.1.1-macos-arm64.zip](https://github.com/Dbcube/binaries/releases/download/query-engine/query-engine-v2.1.1-macos-arm64.zip) |

Each ZIP carries three artifacts: the standalone executable (versioned), the
embedded FFI library and the napi addon (both unversioned — the loader resolves
them by fixed name).

## Install / update

The correct binary for your platform is fetched automatically on first use, or
explicitly:

```bash
dbcube run download query-engine          # latest
dbcube run download query-engine v2.1.1   # a specific version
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
4cb9c5ef4ad1dc35b8ad5854eddd962809a12d37df72cfcc9bd74ed3d2d7e406  query-engine-v2.1.1-windows-x64.zip
f1a89b757ee1247261121472d0a64093241a32befcba33673e4de04a37c6059e  query-engine-v2.1.1-linux-x64.zip
c0e01001bcdd51a8629aab138999c4bf919c0cd5c69d03961d9cef010346ca84  query-engine-v2.1.1-macos-x64.zip
93c500c71de1de0d19a338e303416e4f7b6243f044689d2efb954eea6dfe8173  query-engine-v2.1.1-macos-arm64.zip
```
