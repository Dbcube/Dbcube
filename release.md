# schema-engine v1.1.0

The **schema engine** powers DBCube's declarative schema workflow: it reads your
`.cube` files and turns them into real database structure across MySQL,
PostgreSQL, SQLite and MongoDB.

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
| Windows x64 | [schema-engine-v1.1.0-windows-x64.zip](https://github.com/Dbcube/binaries/releases/download/schema-engine/schema-engine-v1.1.0-windows-x64.zip) |
| Linux x64 | [schema-engine-v1.1.0-linux-x64.zip](https://github.com/Dbcube/binaries/releases/download/schema-engine/schema-engine-v1.1.0-linux-x64.zip) |
| macOS x64 (Intel) | [schema-engine-v1.1.0-macos-x64.zip](https://github.com/Dbcube/binaries/releases/download/schema-engine/schema-engine-v1.1.0-macos-x64.zip) |
| macOS arm64 (Apple Silicon) | [schema-engine-v1.1.0-macos-arm64.zip](https://github.com/Dbcube/binaries/releases/download/schema-engine/schema-engine-v1.1.0-macos-arm64.zip) |

## Install / update

The correct binary for your platform is fetched automatically, or explicitly:

```bash
dbcube run download schema-engine          # latest
dbcube run download schema-engine v1.1.0   # a specific version
```

## Compatibility

- Node.js 18+ · Windows x64, Linux x64, macOS x64 & arm64.
- Works with MySQL, PostgreSQL, SQLite and MongoDB.

## Checksums (SHA-256)

```
c2c21c7b01674496f08062573c8724f0869940248c62ba1cdaae3e10c3ba2c3e  schema-engine-v1.1.0-windows-x64.zip
fd833def929a8648e16a2f56eb0d91cbe25cf08e1b9359580960d5060d4275be  schema-engine-v1.1.0-linux-x64.zip
0e0384b6f72b9a6e3d4353a11937f4c4bfd8924536a190e54f49a98392be2196  schema-engine-v1.1.0-macos-x64.zip
f0a57a743a2959fad9d6a2c40ea35c59ba7fb3011ba7fd04d8f7b6b5227758e7  schema-engine-v1.1.0-macos-arm64.zip
```
