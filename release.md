# schema-engine v1.1.2

The **schema engine** powers DBCube's declarative schema workflow: it reads your
`.cube` files and turns them into real database structure across MySQL,
PostgreSQL, SQLite and MongoDB.

## What's new in v1.1.2

- **`config.db` se crea siempre que se ejecute algo** — al aplicar triggers (y
  cualquier operación que use la base de configuración local) el motor ahora crea
  el directorio `.dbcube` y el archivo `config.db` si no existen todavía. Antes
  solo se creaban al ejecutar `.cube` de tablas, por lo que aplicar un trigger en
  un proyecto sin migraciones previas fallaba con
  `unable to open database file` (SQLite code 14). El conector SQLite del config
  usa ahora `create_if_missing`.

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
| Windows x64 | [schema-engine-v1.1.2-windows-x64.zip](https://github.com/Dbcube/binaries/releases/download/schema-engine/schema-engine-v1.1.2-windows-x64.zip) |
| Linux x64 | [schema-engine-v1.1.2-linux-x64.zip](https://github.com/Dbcube/binaries/releases/download/schema-engine/schema-engine-v1.1.2-linux-x64.zip) |
| macOS x64 (Intel) | [schema-engine-v1.1.2-macos-x64.zip](https://github.com/Dbcube/binaries/releases/download/schema-engine/schema-engine-v1.1.2-macos-x64.zip) |
| macOS arm64 (Apple Silicon) | [schema-engine-v1.1.2-macos-arm64.zip](https://github.com/Dbcube/binaries/releases/download/schema-engine/schema-engine-v1.1.2-macos-arm64.zip) |

## Install / update

The correct binary for your platform is fetched automatically, or explicitly:

```bash
dbcube run download schema-engine          # latest
dbcube run download schema-engine v1.1.2   # a specific version
```

## Compatibility

- Node.js 18+ · Windows x64, Linux x64, macOS x64 & arm64.
- Works with MySQL, PostgreSQL, SQLite and MongoDB — local or cloud (TLS).

## Checksums (SHA-256)

```
730dbf4616f392680240d3031bbacdfc651a7a62f2f0c92aea830e9f26afb544  schema-engine-v1.1.2-windows-x64.zip
a81a916caaf1507fc9a2fdeb9f3dd8e37a6de45c4efc8fda55d7d4c32249ca91  schema-engine-v1.1.2-linux-x64.zip
9e1f332cef640290e0e0ce8b1014ac1a7351582c2584f2d0e87a6c98a7c6d5e8  schema-engine-v1.1.2-macos-x64.zip
ec0be562380a2f59d5a25c4d1429434f4b349177ddbcf5217a7337ffdadbe7a1  schema-engine-v1.1.2-macos-arm64.zip
```
