# Architecture (high level)

Dbcube splits cleanly into two halves: a thin, ergonomic **TypeScript layer** you
write against, and a **native core** that does the heavy lifting off the event
loop. You describe the query; the core executes it and hands back plain objects.

```
┌─────────────────┐     ┌──────────────────┐     ┌───────────────┐     ┌────────────┐
│   Your code     │────▶│ Type-safe query  │────▶│   Rust core   │────▶│  Database  │
│  (TypeScript)   │     │     builder      │     │ (pooled conns)│     │            │
└─────────────────┘     └──────────────────┘     └───────────────┘     └────────────┘
        ▲                                                                      │
        └──────────────────  plain JS objects (decoded & typed)  ◀────────────┘
```

## The pieces you touch

- **Query builder** — a fluent, fully typed API (`db.table<T>(...)`,
  `where`/`orderBy`/`get`, `insert`/`update`/`delete`, `transaction`/`batch`,
  `with` for relations, `raw` as an escape hatch).
- **`.cube` schema files** — declarative tables, seeders, alters and runtime
  triggers, with generated TypeScript types (`npx dbcube generate`).
- **CLI** — create/alter/seed tables, generate types, introspect (`pull`),
  migrate and roll back, plus a health `doctor`.

## The core (native)

Query parsing, SQL generation, execution, connection pooling and row decoding run
in a compiled **Rust engine**, not in the Node.js event loop. That's why reads,
transactions and concurrency stay fast under real load — see the
[reproducible benchmarks](https://dbcube.dev/performance/benchmarks).

`db.batch(...)` is notable: it ships *begin + every write + commit* in a **single
network round-trip**, instead of one per statement.

## One API, many engines

The builder is engine-agnostic; only your config entry changes. SQL engines map
to SQL; MongoDB maps to its native query language. Engine-specific features
(window functions, Mongo command documents) live behind `raw()`.

## What's where

This repository is the **public home** of Dbcube: docs, examples, Docker setup,
and community. The published packages live on npm:

| npm package | Role |
|---|---|
| `dbcube` | The all-in-one package you install |
| `@dbcube/query-builder` | The fluent query API |
| `@dbcube/schema-builder` | `.cube` schema handling |
| `@dbcube/cli` | The `dbcube` command-line tool |
| `@dbcube/core` | Engine bridge & connection management |

The native engine is distributed as a prebuilt binary, fetched automatically for
your platform on install — no toolchain required.

> The engines are open source (Apache 2.0) and live in [`engines/`](./engines):
> the prebuilt binaries are compiled from that code, and each release publishes
> SHA-256 checksums.

> For the day-to-day API and guides, see **[dbcube.dev](https://dbcube.dev)**.
