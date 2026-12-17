# query-engine v2.1.4

**Security fix: column names can no longer inject SQL.** Upgrade if your
application ever passes a column name that comes from a request, such as a
search filter or a sort column.

## What was wrong

The engine quoted column names, except when a name contained `(` or a space:
then it copied the name into the SQL unchanged. That exception exists for
SELECT expressions like `COUNT(id) AS count`, but it also applied to WHERE,
HAVING, ORDER BY, GROUP BY and JOIN ON. So this was injectable:

```ts
db.table('users').where(filter.name, '=', value)   // filter.name from a request
db.table('users').orderBy(req.query.sort, 'ASC')
```

A column name like `(SELECT ...)` ran as a subquery. Values were always sent as
parameters; only identifiers were affected.

## What v2.1.4 does

- **Columns in WHERE, HAVING, ORDER BY, GROUP BY and JOIN ON are always
  quoted**, part by part (`users.id` → `"users"."id"`). Anything that is not a
  column becomes a single quoted name, and the database rejects it as an unknown
  column. Quotes inside a name are doubled, so they cannot close it.
- **Plain aggregates still work** where `having()` documents them: `COUNT(*)`,
  `SUM(orders.total)`, `COUNT(DISTINCT user_id)`. They must match a strict
  pattern, and their argument is quoted too.
- **The JOIN type and operator, and the ORDER BY direction**, are checked
  against a fixed list in the engine.
- **SQLite identifiers use backticks.** With double quotes, SQLite reads an
  unknown name as a string, so a bad column silently matched nothing instead of
  failing.

`select()` and `selectRaw()` still accept SQL expressions on purpose. Never build
them from request input.

## Breaking change

Passing an SQL expression as a WHERE, ORDER BY or GROUP BY column, for example
`where('LOWER(email)', '=', x)`, now fails with an unknown-column error. Use
`db.raw()` with parameters for those queries.

Everything else behaves as before, including v2.1.3's support for both `?` and
`$1` in raw SQL.

## Binaries available

### Latest

| Platform | Download |
|---|---|
| Windows x64 | [query-engine-v2.1.4-windows-x64.zip](https://github.com/Dbcube/binaries/releases/download/query-engine/query-engine-v2.1.4-windows-x64.zip) |
| Linux x64 | [query-engine-v2.1.4-linux-x64.zip](https://github.com/Dbcube/binaries/releases/download/query-engine/query-engine-v2.1.4-linux-x64.zip) |
| macOS x64 (Intel) | [query-engine-v2.1.4-macos-x64.zip](https://github.com/Dbcube/binaries/releases/download/query-engine/query-engine-v2.1.4-macos-x64.zip) |
| macOS arm64 (Apple Silicon) | [query-engine-v2.1.4-macos-arm64.zip](https://github.com/Dbcube/binaries/releases/download/query-engine/query-engine-v2.1.4-macos-arm64.zip) |

Each ZIP carries three artifacts: the standalone executable (versioned), the
embedded FFI library and the napi addon (both unversioned — the loader resolves
them by fixed name).

## Install / update

The correct binary for your platform is fetched automatically on first use, or
explicitly:

```bash
dbcube update                             # latest engines
dbcube run download query-engine v2.1.4   # a specific version
```

## Compatibility

- Node.js 18+ · Windows x64, Linux x64, macOS x64 & arm64.
- Works with MySQL, PostgreSQL, SQLite, MongoDB and Turso — local or cloud (TLS).
- Backward-compatible with v2.1.3, except for the breaking change above. No configuration changes.

## Checksums (SHA-256)

```
705f672fd9b90c6ac7fb679cd6725676141e741f992597228674913180678379  query-engine-v2.1.4-windows-x64.zip
c88897a83cba125f242de004c0a06b20f3e28cdedf58f1655f2395631600305b  query-engine-v2.1.4-linux-x64.zip
b5023cece7409bca8d63f6cdaa3e5b4ca5efd096a09a5443a99bd6fe19f256f9  query-engine-v2.1.4-macos-x64.zip
83be684f6453e3e91a8c23ed2ae67fdeff89e147cc803e37bd5eaadbfcfa8da1  query-engine-v2.1.4-macos-arm64.zip
```
