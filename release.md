# schema-engine v1.1.1

The **schema engine** powers DBCube's declarative schema workflow: it reads your
`.cube` files and turns them into real database structure across MySQL,
PostgreSQL, SQLite and MongoDB.

## What's new in v1.1.1

- **Cloud databases over TLS** — connect to managed providers (Supabase, Neon,
  RDS, PlanetScale, Aiven, MongoDB Atlas) with a single `URL` connection string;
  TLS is negotiated automatically.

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
0ff6762c39c1fce2e161cc76da7d328d7311c5a80a20bd03574bea24030050de  schema-engine-v1.1.1-windows-x64.zip
aca7a2feea447b90980bcf46c556b2372d6e96818fd6eea524f251b46f540d75  schema-engine-v1.1.1-linux-x64.zip
73a849a321d42ea95751aaa3ab7f822400db05dfc4fd3bcec231dc29eb9e3313  schema-engine-v1.1.1-macos-x64.zip
cee79674f4079595b2bb55cf4a8b3e3bc71626435607dab050863534e88d5e74  schema-engine-v1.1.1-macos-arm64.zip
```
