# schema-engine v2.1.2

The **schema engine** powers Dbcube's declarative schema workflow: it reads your
`.cube` files and turns them into real database structure across MySQL,
PostgreSQL, SQLite and MongoDB.

## What's new in v2.1.2

**Named, bounded PostgreSQL connections.** The schema engine (the process behind
`dbcube run`, migrations, seeders and triggers) now:

- identifies its connections as `dbcube-schema` in `pg_stat_activity`, or uses
  the `application_name` your URL carries. Before, connections made from
  host/port/user settings had no name and showed up as unidentified clients;
- opens at most 2 connections per pool (sqlx defaulted to 10), which is plenty
  for a short-lived CLI process.

Versioned together with query-engine v2.1.2.

## What's new in v2.1.0

**Vector columns are now part of the schema language.** A table stops being
either relational or vectorial — it can be both, and the engine materializes it.

- **New column types `vector` and `blob`.** A `vector` column declares its
  dimension, and optionally a metric, an index method and the columns that feed
  it:

  ```ts
  embedding: {
    type: "vector";
    dimension: 1536;                 // required — the per-column lock
    metric: "cosine";                // cosine | euclidean | dotProduct
    index: "hnsw";                   // hnsw | ivfflat | none
    from: ["name", "description"];   // auto-embed source columns
    model: "text-embedding-3-small";
    sync: "auto";
  };
  ```

- **What it generates on PostgreSQL** — `CREATE EXTENSION IF NOT EXISTS vector`
  before the table, the column as `vector(<dimension>)`, and an ANN index after
  it with the opclass derived from the metric (cosine → `vector_cosine_ops`,
  euclidean → `vector_l2_ops`, dotProduct → `vector_ip_ops`). Both `table:fresh`
  and `table:refresh` emit them.

- **`dbcube_vectors_config`** — the engine persists one row per vector column
  (dimension, metric, index type, `from`, model, sync) into the local config
  database. This is the contract the ORM reads to auto-embed on insert/update
  and to search the column; without it the declarative half would not exist.

- **Vectors are PostgreSQL-only, and say so.** On another engine, or with the
  dimension missing, `table:fresh` fails with an explicit error instead of
  producing a table that would break at the first query.

Everything is additive: a `.cube` without vector columns parses and behaves
exactly as before.

### Fixed

- **Boolean `defaultValue` no longer breaks PostgreSQL.** A column declared
  `{ type: "boolean"; defaultValue: "false" }` generated `DEFAULT 0`, which
  PostgreSQL rejects outright ("column is of type boolean but default
  expression is of type integer") because it has a real BOOLEAN type and no
  implicit cast from integer. It now emits `DEFAULT TRUE` / `DEFAULT FALSE` on
  PostgreSQL and keeps `1` / `0` on MySQL and SQLite, which have no boolean type
  of their own.
- **`description` is optional in `@meta` again.** `@meta({ name: "users"; });`
  did not match the parser, so the table name came out empty and the engine
  emitted `CREATE TABLE  (...)` — a syntax error that named no table. A missing
  name is now a clear error at parse time instead of invalid SQL at execution
  time, and the properties may appear in any order.

### Also included (from the unreleased v1.1.2 line)

- **`config.db` is created whenever the engine runs.** Applying a trigger in a
  project with no prior migration used to fail with `unable to open database
  file` (SQLite code 14), because `.dbcube/config.db` was only created by table
  operations. The config's SQLite connector now uses `create_if_missing`.
- PostgreSQL seeder, autoincrement and `fresh` drop-order fixes.

## What's new in v1.1.1

- **Cloud databases over TLS** — connect to managed providers (Supabase, Neon,
  RDS, PlanetScale, Aiven, MongoDB Atlas) with a single `URL` connection string;
  TLS is negotiated automatically.
- **Managed databases skip `CREATE DATABASE`** — when a `URL` is provided the
  database already exists at the provider, so the engine no longer attempts to
  create it (fixes a "zero-length delimited identifier" error on cloud setups).

## What it does

- **`.cube` schema files** — parses `.table.cube`, `.alter.cube`, `.seeder.cube`
  and `.trigger.cube` definitions.
- **Migrations** — `table:fresh`, `table:refresh` and `table:alter` create and
  evolve tables, ordering them so foreign-key targets come first.
- **Safe ALTERs with rollback** — `.alter.cube` applies only pending changes;
  `migrate:rollback` reverts them.
- **Seeders & triggers** — loads seed datasets and registers runtime triggers.
- **Introspection** — `dbcube run pull` generates `.cube` files from an existing
  database.

## Binaries available

### Latest

| Platform | Download |
|---|---|
| Windows x64 | [schema-engine-v2.1.2-windows-x64.zip](https://github.com/Dbcube/binaries/releases/download/schema-engine/schema-engine-v2.1.2-windows-x64.zip) |
| Linux x64 | [schema-engine-v2.1.2-linux-x64.zip](https://github.com/Dbcube/binaries/releases/download/schema-engine/schema-engine-v2.1.2-linux-x64.zip) |
| macOS x64 (Intel) | [schema-engine-v2.1.2-macos-x64.zip](https://github.com/Dbcube/binaries/releases/download/schema-engine/schema-engine-v2.1.2-macos-x64.zip) |
| macOS arm64 (Apple Silicon) | [schema-engine-v2.1.2-macos-arm64.zip](https://github.com/Dbcube/binaries/releases/download/schema-engine/schema-engine-v2.1.2-macos-arm64.zip) |

## Install / update

The correct binary for your platform is fetched automatically, or explicitly:

```bash
dbcube run download schema-engine          # latest
dbcube run download schema-engine v2.1.2   # a specific version
```

## Compatibility

- Node.js 18+ · Windows x64, Linux x64, macOS x64 & arm64.
- Works with MySQL, PostgreSQL, SQLite and MongoDB — local or cloud (TLS).
- Vector columns require PostgreSQL with the `pgvector` extension available.

## Checksums (SHA-256)

```
211a1103d716ef8f890efa8fec455f7d056e6bacc1eba238c39278a9c040b56a  schema-engine-v2.1.2-windows-x64.zip
bb7627a6d017ab3c0b97989d1f2878749e4f729a3c15b475dcee4ac375a44b95  schema-engine-v2.1.2-linux-x64.zip
7fc7683139639b113699e0b27a56296eee8949bf22c703fc4c6e8a2bb66544e5  schema-engine-v2.1.2-macos-x64.zip
386dbcec46ab75e43b9121e30b40a9a83307740e28b3a35da6546f8b14a86176  schema-engine-v2.1.2-macos-arm64.zip
```
