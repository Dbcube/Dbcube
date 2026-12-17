# Migrating from Dbcube 5.x to 6.x

The 6.x API is a superset of 5.x: no method, export or config option was removed.
`dbcube.database('main').table('users')`, `config.set({ databases })` and your `.cube`
files keep working. What changed is **behavior**: inputs that 5.x silently ignored or
passed through now raise an error. Each change below closes a way to delete or read
more rows than intended, or to inject SQL or MongoDB operators.

## 1. Upgrade the packages and the engine together

A `^5` range does not pick up 6.x. Install both packages explicitly:

```bash
npm install dbcube@6 @dbcube/cli@6
npx dbcube update
```

`npx dbcube update` downloads the latest engine release (v2.x, see the
[engine changelog](https://github.com/Dbcube/binaries/blob/main/CHANGELOG.md)), not
an engine numbered 6.x. If your Dockerfile or deploy script runs `dbcube update`, it
already gets the latest engine, so upgrade the npm packages at the same time.

Check what is installed with `npx dbcube -v`.

## 2. Filters without a value now throw

In 5.x, a condition whose value was `undefined` or `null` was dropped. With
`delete()` or `update()`, that meant **every row** was affected.

```ts
// 5.x: if req.params.id is undefined, this deletes the whole table
// 6.x: throws
await db.table('orders').where('id', '=', req.params.id).delete();
```

What now throws:

| Call | Error when |
|---|---|
| `where`, `orWhere`, `having`, `find` | the value is `undefined` or `null` |
| `whereIn`, `whereNotIn` | the list is empty |
| `whereBetween` | fewer than two bounds |
| `update()`, `delete()` | the WHERE has no conditions left |

How to fix your code:

```ts
// Optional filters: add the condition only when there is a value
let q = db.table('orders');
if (status !== undefined) q = q.where('status', '=', status);
if (ids.length > 0) q = q.whereIn('id', ids);
const rows = await q.get();

// Comparing with NULL
await db.table('users').whereNull('deleted_at').get();

// Emptying a table on purpose
await db.table('sessions').truncate();
```

On MongoDB, `where(col, '=', null)` is still valid (it matches null or missing
fields).

## 3. Column arguments are names, not SQL

`where`, `orWhere`, `orderBy`, `groupBy`, `having` and `join` quote each column as an
identifier (`users.email` becomes `"users"."email"`). In 5.x they were copied raw
into the SQL, which allowed injection when a column name came from a request.

```ts
// 6.x: fails — "LOWER(email)" is not a column
db.table('users').where('LOWER(email)', '=', 'a@b.c');

// Use raw() with parameters for expressions
db.raw('SELECT * FROM users WHERE LOWER(email) = ?', ['a@b.c']);
```

- `having()` still accepts simple aggregates: `COUNT(*)`, `SUM(col)`, `AVG(table.col)`.
  On PostgreSQL use the aggregate, not a SELECT alias: `having('COUNT(*)', '>', 5)`.
- `select()` and `selectRaw()` still accept expressions. Never build them from
  request input.
- JOIN types, operators and the ORDER BY direction (`asc` / `desc`) are checked
  against an allowlist.
- If users choose the sort column, map their input to a fixed list of columns.

## 4. MongoDB: values are values

Objects with `$` keys in a `where()` value, and field names that start with `$`, are
rejected:

```ts
// 6.x: throws — 5.x ran { $ne: null } as an operator
db.table('users').where('password', '=', { $ne: null });
```

Use the builder methods instead (`where(col, '!=', x)`, `whereNull`, `whereIn`, …).
Typed values the engine returns (`{ $oid: … }`, `{ $date: … }`, `$numberLong`, …) are
still accepted, so round-tripping an `_id` works.

## 5. Smaller changes

- `db.raw()` accepts `?` and `$1, $2…` placeholders on every database.
- SQLite identifiers are quoted with backticks. This only changes generated SQL.
- New optional packages: `@dbcube/ai`, `@dbcube/vector`, `@dbcube/rag`.
- New config option: `sessionIdleTimeoutMs` (default 5 minutes).

## Checklist

1. Install `dbcube@6` and `@dbcube/cli@6`, then run `npx dbcube update`.
2. Search your code for `where(`, `whereIn(` and `find(` calls fed by optional input;
   guard them as in section 2.
3. Search for expressions passed as column names to `where`, `orderBy`, `groupBy`;
   move them to `raw()` or `selectRaw()`.
4. MongoDB: search for objects with `$` keys passed as `where()` values.
5. Run your test suite against a real database.

Full list of changes: [CHANGELOG.md](./CHANGELOG.md).
