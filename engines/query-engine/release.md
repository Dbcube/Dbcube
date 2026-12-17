# query-engine v2.1.5

**Security fix for MongoDB: request data can no longer act as an operator.**
Upgrade if you use Dbcube with MongoDB. PostgreSQL, MySQL and SQLite got their
fix in v2.1.4, which this version includes.

## What was wrong

The MongoDB filter was built from column names and values without checking them
for operators:

```ts
// body.token = { "$ne": null } matched any user
db.table('users').where('token', '=', body.token).first()

// filter.name = "$where" ran JavaScript on the MongoDB server
db.table('users').where(filter.name, '=', filter.value).get()
```

## What v2.1.5 does

- **Operators inside values are rejected** in `where()`, including lists and
  nested objects: `$ne`, `$gt`, `$regex`, regular expressions and the rest. The
  query fails with a clear error.
- **Operators as field names are rejected** in `where()`, `orderBy()` and
  `sum/avg/max/min`. DBRef fields such as `author.$id` still work.
- **Equality uses `$eq`**, so a value is always compared literally.
- **Values returned by the engine still work** in the next query: `{ $oid }`,
  dates, numbers and binary. `where('_id', '=', row._id)` behaves as before.

The same checks apply inside transactions, and to updates and deletes.

`raw()` still sends your command document to MongoDB as it is, and so do the
conflict keys of `upsert()`. Check the type of request values before using them
there.

## Breaking change

Code that passed an operator on purpose, such as
`where('age', '=', { $gt: 30 })`, now fails. Use the builder's operators
(`where('age', '>', 30)`, `LIKE`, `IN`, `BETWEEN`) or `raw()`.

Nothing changes for PostgreSQL, MySQL and SQLite.

## Binaries available

### Latest

| Platform | Download |
|---|---|
| Windows x64 | [query-engine-v2.1.5-windows-x64.zip](https://github.com/Dbcube/binaries/releases/download/query-engine/query-engine-v2.1.5-windows-x64.zip) |
| Linux x64 | [query-engine-v2.1.5-linux-x64.zip](https://github.com/Dbcube/binaries/releases/download/query-engine/query-engine-v2.1.5-linux-x64.zip) |
| macOS x64 (Intel) | [query-engine-v2.1.5-macos-x64.zip](https://github.com/Dbcube/binaries/releases/download/query-engine/query-engine-v2.1.5-macos-x64.zip) |
| macOS arm64 (Apple Silicon) | [query-engine-v2.1.5-macos-arm64.zip](https://github.com/Dbcube/binaries/releases/download/query-engine/query-engine-v2.1.5-macos-arm64.zip) |

Each ZIP carries three artifacts: the standalone executable (versioned), the
embedded FFI library and the napi addon (both unversioned — the loader resolves
them by fixed name).

## Install / update

The correct binary for your platform is fetched automatically on first use, or
explicitly:

```bash
dbcube update                             # latest engines
dbcube run download query-engine v2.1.5   # a specific version
```

## Compatibility

- Node.js 18+ · Windows x64, Linux x64, macOS x64 & arm64.
- Works with MySQL, PostgreSQL, SQLite, MongoDB and Turso — local or cloud (TLS).
- Backward-compatible with v2.1.4, except for the breaking change above. No configuration changes.

## Checksums (SHA-256)

```
d7be5d14cff3c72e7952db994c86a36b23004aab5208ff4b92b3e50ccd3c7fc3  query-engine-v2.1.5-windows-x64.zip
463c1800821c869ab0d9152c7396fa4d7558c8f8d4596a0e73dcd6b257f04660  query-engine-v2.1.5-linux-x64.zip
7bc46f005e3601b951dd75a4e936f8736647652ad220650b923fc5ac34ee80c3  query-engine-v2.1.5-macos-x64.zip
bca2e285b2843d855c926f0fd734a029e1d07e38fae9e9f38153225e3f0d69b0  query-engine-v2.1.5-macos-arm64.zip
```
