# schema-engine v1.1.1

The **schema engine** powers DBCube's declarative schema workflow: it reads your
`.cube` files and turns them into real database structure across MySQL,
PostgreSQL, SQLite and MongoDB.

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
| Windows x64 | [schema-engine-v1.1.1-windows-x64.zip](https://github.com/Dbcube/binaries/releases/download/schema-engine/schema-engine-v1.1.1-windows-x64.zip) |
| Linux x64 | [schema-engine-v1.1.1-linux-x64.zip](https://github.com/Dbcube/binaries/releases/download/schema-engine/schema-engine-v1.1.1-linux-x64.zip) |
| macOS x64 (Intel) | [schema-engine-v1.1.1-macos-x64.zip](https://github.com/Dbcube/binaries/releases/download/schema-engine/schema-engine-v1.1.1-macos-x64.zip) |
| macOS arm64 (Apple Silicon) | [schema-engine-v1.1.1-macos-arm64.zip](https://github.com/Dbcube/binaries/releases/download/schema-engine/schema-engine-v1.1.1-macos-arm64.zip) |

## Install / update

The correct binary for your platform is fetched automatically, or explicitly:

```bash
dbcube run download schema-engine          # latest
dbcube run download schema-engine v1.1.1   # a specific version
```

## Compatibility

- Node.js 18+ · Windows x64, Linux x64, macOS x64 & arm64.
- Works with MySQL, PostgreSQL, SQLite and MongoDB — local or cloud (TLS).

## Checksums (SHA-256)

```
b6a0b2eaccbb272363703d90405a56c4ee0bc027d667659f51f0b47066b19bf4  schema-engine-v1.1.1-windows-x64.zip
d8c0828733d43ae5bb83acb86bb02dd9b138a44abf26c1114c585e1c0a6200d7  schema-engine-v1.1.1-linux-x64.zip
6da69d5f81c946448f060863710a02ac7cff56b6022e6773d20c37fc8d5d9bbf  schema-engine-v1.1.1-macos-x64.zip
44fb9828768fd7781c043eca761a7fd6a0ba3327fd6e27a987c4f2aa0b9b7e30  schema-engine-v1.1.1-macos-arm64.zip
```
