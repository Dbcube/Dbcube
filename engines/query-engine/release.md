# query-engine v2.1.6

**A condition without a value is now an error, not a missing filter.** Upgrade
on every database: before this version, a missing value could make `delete()`
empty the whole table.

## What was wrong

On PostgreSQL, MySQL and SQLite, a `where` whose value was `undefined`, `null`
or an empty list was silently dropped, and the query ran without it:

```ts
// req.body.id is missing → DELETE FROM users, with no WHERE
await db.table('users').where('id', '=', req.body.id).delete();
```

Reads were affected too: a missing tenant or owner id returned every row.

## What v2.1.6 does

- **`where`, `orWhere` and `having` fail** with a clear error when the value is
  `undefined` or `null`, when `IN` / `NOT IN` get an empty list, or when
  `BETWEEN` does not get two values. This applies to reads and writes, inside
  groups and inside transactions.
- **An `update()` or `delete()` whose WHERE ends up with no conditions** (for
  example an empty `whereGroup()`) fails instead of touching every row.
- **MongoDB** gets the same checks, except that `where(col, '=', null)` stays
  valid there: it matches a null or missing field.

Valid values such as `0`, `''` and `false` work as before, and so does a query
with no `where` at all.

## Breaking change

Code that relied on a missing value being ignored, for example an optional
filter written as `where('status', '=', req.query.status)`, now fails. Add the
condition only when there is a value. To match NULL on SQL databases, use
`whereNull()` / `whereNotNull()`.

## With npm 6.0.1

`@dbcube/query-builder` 6.0.1 adds the same checks in the builder, so the error
appears where the condition is written. It also makes `whereIn()` /
`whereNotIn()` with an empty list an error (6.0.0 dropped them before they
reached the engine), and on MongoDB compares the conflict keys of `upsert()`
literally. The engine fix works with npm 6.0.0 too.

## Binaries available

### Latest

| Platform | Download |
|---|---|
| Windows x64 | [query-engine-v2.1.6-windows-x64.zip](https://github.com/Dbcube/binaries/releases/download/query-engine/query-engine-v2.1.6-windows-x64.zip) |
| Linux x64 | [query-engine-v2.1.6-linux-x64.zip](https://github.com/Dbcube/binaries/releases/download/query-engine/query-engine-v2.1.6-linux-x64.zip) |
| macOS x64 (Intel) | [query-engine-v2.1.6-macos-x64.zip](https://github.com/Dbcube/binaries/releases/download/query-engine/query-engine-v2.1.6-macos-x64.zip) |
| macOS arm64 (Apple Silicon) | [query-engine-v2.1.6-macos-arm64.zip](https://github.com/Dbcube/binaries/releases/download/query-engine/query-engine-v2.1.6-macos-arm64.zip) |

Each ZIP carries three artifacts: the standalone executable (versioned), the
embedded FFI library and the napi addon (both unversioned — the loader resolves
them by fixed name).

## Install / update

The correct binary for your platform is fetched automatically on first use, or
explicitly:

```bash
dbcube update                             # latest engines
dbcube run download query-engine v2.1.6   # a specific version
```

## Compatibility

- Node.js 18+ · Windows x64, Linux x64, macOS x64 & arm64.
- Works with MySQL, PostgreSQL, SQLite, MongoDB and Turso — local or cloud (TLS).
- Backward-compatible with v2.1.5, except for the breaking change above. No configuration changes.

## Checksums (SHA-256)

```
19d04b9ad1d8775261704497481e4bdcaa4671e6ec817580dc254fb86c1fd768  query-engine-v2.1.6-windows-x64.zip
85aae854fb6eb14067b00cf10288c42f354f60065c6eb9bbd31ae9408ff50b03  query-engine-v2.1.6-linux-x64.zip
ba086abc0d59bdb6b1b43c79f13cccdfe11ffa37e4b90e8e4108168b74afac09  query-engine-v2.1.6-macos-x64.zip
17be3b3604ce06810c6811fd5661b84768a983c4dd716db42d6454e10fe75645  query-engine-v2.1.6-macos-arm64.zip
```
