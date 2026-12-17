# Changelog

All notable changes to the Dbcube npm packages are documented here. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the packages use
[Semantic Versioning](https://semver.org/).

**Two version numbers.** The eight npm packages (`dbcube`, `@dbcube/cli`,
`@dbcube/core`, `@dbcube/query-builder`, `@dbcube/schema-builder`, `@dbcube/ai`,
`@dbcube/vector`, `@dbcube/rag`) always share one version (6.x). The Rust engines
(`query-engine`, `schema-engine`) have their own numbering (v2.x) and are installed
with `npx dbcube update`, which always fetches the latest engine release. Engine
changes are listed in the
[Dbcube/binaries changelog](https://github.com/Dbcube/binaries/blob/main/CHANGELOG.md).

Upgrading from 5.x? Read [MIGRATING-5-to-6.md](./MIGRATING-5-to-6.md).

## [6.0.1] - 2026-12-17

Recommended engine: **query-engine v2.1.6**. Run `npx dbcube update` after upgrading.

### Security
- Column names in `where`, `orWhere`, `orderBy`, `groupBy`, `having` and `join` are
  quoted as identifiers and no longer reach the SQL raw (query-engine v2.1.4). JOIN
  types, operators and the ORDER BY direction are checked against an allowlist.
- MongoDB: objects with `$` keys in a `where()` value (for example `{ $ne: null }`)
  and field names starting with `$` (`$where`, `$expr`) are rejected instead of being
  run as operators (query-engine v2.1.5). Typed values returned by the engine
  (`$oid`, `$date`, `$numberLong`, …) are still accepted.

### Changed
- **Breaking:** `where`, `orWhere`, `having` and `find` throw when the value is
  `undefined` or `null`. Before, the condition was silently dropped, so
  `delete()` or `update()` with a missing value affected every row. Use
  `whereNull()` / `whereNotNull()` to compare with NULL. On MongoDB,
  `where(col, '=', null)` is still valid.
- **Breaking:** `whereIn(col, [])`, `whereNotIn(col, [])` and `whereBetween()` with
  fewer than two bounds throw. In 6.0.0 an empty `whereIn` was dropped before the
  query was sent.
- **Breaking:** an `update()` or `delete()` whose WHERE ends up with no conditions
  is rejected by the engine (query-engine v2.1.6). Use `truncate()` to empty a table.
- MongoDB `upsert()` compares conflict keys literally (`$eq`), and an `undefined`
  conflict key throws.
- `db.raw()` accepts both `?` and `$1, $2…` placeholders on every database
  (query-engine v2.1.3).
- SQLite identifiers are quoted with backticks.

## [6.0.0] - 2026-09-13

Engines: **query-engine and schema-engine v2.1.0**.

### Added
- Data + AI packages on npm: `@dbcube/ai`, `@dbcube/vector` and `@dbcube/rag`. They
  are optional; the query builder loads them only when an AI method is called
  (`search()`, `similarTo()`, `ask()`, `chat()`, …).
- `vector` and `blob` column types in `.cube` files. On PostgreSQL a `vector` column
  becomes `vector(N)` with `CREATE EXTENSION vector` and an HNSW or IVFFlat index.
- `sessionIdleTimeoutMs` in the database config: the server reaps connections left
  open by crashed processes (default 5 minutes).
- Exported config types: `DatabaseDefinition`, `DatabaseConnectionConfig`,
  `DatabasePoolConfig`, `DatabaseDaemonConfig`, `DatabaseType`.

### Changed
- All npm packages share one version number. The packages were briefly published
  as 2.1.0 and 2.1.1; those versions are deprecated and contain the same code as
  6.0.0.

### Fixed
- `table:refresh` could report success when `CREATE TABLE` failed.
- `defaultValue` on a boolean column generated `DEFAULT 0` on PostgreSQL.
- A self-referencing foreign key put tables in the wrong creation order.
- `@meta` without `description` lost the table name and produced invalid SQL.
- `table:refresh` could erase its own schema history.
- `dbcube update` installs the embedded engine too, and repairs an incomplete
  installation.

## 5.x

Releases before 6.0.0 were published from separate repositories and have no
changelog here.

[6.0.1]: https://github.com/Dbcube/Dbcube/releases/tag/v6.0.1
[6.0.0]: https://github.com/Dbcube/Dbcube/releases/tag/v6.0.0
