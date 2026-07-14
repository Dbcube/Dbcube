<p align="center">
  <a href="https://dbcube.dev">
    <img src="https://raw.githubusercontent.com/Dbcube/website/main/public/banners/core.png" alt="@dbcube/core" width="100%">
  </a>
</p>

# @dbcube/core

Core runtime for the [DBCube](https://www.npmjs.com/package/dbcube) ecosystem. You normally don't install this package directly — it ships as a dependency of `dbcube` (the ORM), `@dbcube/query-builder` and `@dbcube/schema-builder`.

## What it does

- **Engine management**: downloads, versions and runs the Rust `query-engine` and `schema-engine` binaries for your platform.
- **Daemon mode**: keeps the query engine alive as a local TCP server with warm connection pools (sub-millisecond dispatch), with automatic fallback to one-shot mode. Disable with `DBCUBE_DAEMON=0`.
- **Config loading**: parses `dbcube.config.js` (`config.set({ databases: { ... } })`) and exposes per-database settings.
- **Processors**: computed fields (`@compute` / `@column` in `.cube` files), trigger metadata and schema diffing used by `table:refresh`.

## Usage

```js
const { QueryEngine } = require("@dbcube/core");

const engine = new QueryEngine("myapp"); // name from dbcube.config.js
const res = await engine.rawQuery("SELECT 1");
```

For application code use the [`dbcube`](https://www.npmjs.com/package/dbcube) ORM instead.

## Documentation

https://dbcube.dev

## License

MIT
