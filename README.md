<div align="center">
  <img src="./.github/banner.png" alt="Dbcube — the type-safe, Rust-powered ORM" width="100%" />
  <p><strong>The type-safe, Rust-powered ORM for Node.js — one fluent API for every database.</strong></p>

  <a href="https://www.npmjs.com/package/dbcube"><img src="https://img.shields.io/npm/v/dbcube.svg?style=flat" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/dbcube"><img src="https://img.shields.io/npm/dm/dbcube.svg?style=flat" alt="npm downloads" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-Apache%202.0-blue.svg" alt="license" /></a>
  <a href="./CONTRIBUTING.md"><img src="https://img.shields.io/badge/PRs-welcome-brightgreen.svg" alt="PRs welcome" /></a>
  <br /><br />

  <a href="https://dbcube.dev/getting-started/introduction">Quickstart</a>
  <span>&nbsp;•&nbsp;</span>
  <a href="https://dbcube.dev">Website</a>
  <span>&nbsp;•&nbsp;</span>
  <a href="https://dbcube.dev/getting-started/introduction">Docs</a>
  <span>&nbsp;•&nbsp;</span>
  <a href="https://github.com/Dbcube/examples">Examples</a>
  <span>&nbsp;•&nbsp;</span>
  <a href="https://dbcube.dev/performance/benchmarks">Benchmarks</a>
  <span>&nbsp;•&nbsp;</span>
  <a href="https://dbcube.dev/blog">Blog</a>
  <hr />
</div>

## What is Dbcube?

**Dbcube** is a modern ORM for Node.js & TypeScript. You write clean, fully typed
code; a **native Rust engine** does query parsing, SQL generation, execution and
row decoding **off the event loop**. The result is an ORM that's fast under real
load and feels great to use.

- 🦀 **Rust core** — the heavy lifting runs in compiled native code, not the JS event loop.
- 🔒 **Type-safe** — generate types from your schema; queries are checked at compile time.
- 🧩 **One API, four engines** — **PostgreSQL, MySQL, SQLite and MongoDB** with the same fluent builder.
- ☁️ **Cloud-ready** — works with **Supabase, Turso, PlanetScale, MongoDB Atlas, Neon, RDS** over TLS.
- 🧊 **Schema as code** — declarative `.cube` files, migrations with rollback, seeders and runtime triggers.
- ⚡ **Fast** — fastest of five ORMs in 5 of 9 operations, and transactions in one round trip, in our [reproducible benchmark](https://github.com/Dbcube/benchmarks).

## Install

```bash
npm install dbcube
```

That's it — the native engine binary is fetched automatically for your platform
(no C++ toolchain required).

## Quickstart

**1. Configure a connection** in `dbcube.config.js`:

```js
module.exports = (config) =>
  config.set({
    databases: {
      app: {
        type: "postgres", // "mysql" | "postgres" | "sqlite" | "mongodb"
        config: { URL: process.env.DATABASE_URL },
      },
    },
  });
```

**2. Describe a table** in `dbcube/users.table.cube`:

```ts
@database("app");

@meta({ name: "users"; description: "User accounts"; });

@columns({
  id:    { type: "int";     options: ["primary", "autoincrement"]; };
  name:  { type: "varchar"; length: "255"; options: ["not null"]; };
  email: { type: "varchar"; length: "255"; options: ["not null", "unique"]; };
  status:{ type: "varchar"; length: "20"; defaultValue: "active"; };
});
```

**3. Create it and generate types:**

```bash
npx dbcube run table:fresh   # create tables from your .cube files
npx dbcube generate          # write dbcube/types.ts
```

**4. Query — typed end to end:**

```ts
import { dbcube } from "dbcube";
import type { User } from "./dbcube/types";

const db = dbcube.database("app");

// read
const users = await db.table<User>("users")
  .where("status", "=", "active")
  .orderBy("age", "DESC")
  .limit(20)
  .get();                                   // → User[]

// write (insert returns the rows, with generated ids)
const [created] = await db.table<User>("users").insert([
  { name: "Ada Lovelace", email: "ada@example.com" },
]);

// atomic transaction in ONE network round-trip
await db.batch((b) => {
  b.table("accounts").where("id", "=", 1).decrement("balance", 200);
  b.table("accounts").where("id", "=", 2).increment("balance", 200);
});

// eager-loaded relations, no N+1
const withOrders = await db.table<User>("users")
  .with("orders", { table: "orders", foreignKey: "user_id", type: "many" })
  .get();
```

> Heads up: `update()` and `delete()` **require** a `where()` (no accidental mass
> writes), `insert()` always takes an array, and `where()` is always
> `where(column, operator, value)`.

## One API, every database

The same query code runs on every engine — only the config entry changes.

| Engine | `type` | Cloud hosts |
|---|---|---|
| PostgreSQL | `postgres` | Supabase · Neon · RDS |
| MySQL | `mysql` | PlanetScale · Aiven |
| SQLite | `sqlite` | Turso (libSQL) |
| MongoDB | `mongodb` | MongoDB Atlas |

```js
// Turso (SQLite at the edge)
edge: { type: "sqlite", config: { URL: process.env.TURSO_URL, AUTH_TOKEN: process.env.TURSO_TOKEN } }
```

## Performance

Dbcube is benchmarked against **Prisma, Drizzle, TypeORM and Knex** on a real
PostgreSQL 16 database — identical schema, data, machine and connection budget.
Against the latest versions (Dbcube 6.0.0 · Prisma 7.10.1 · Drizzle 0.45.4 ·
TypeORM 1.1.4 · Knex 3.3.0, median of 3 runs) it is **fastest in 5 of 9 operations**,
including transactions at about 1.9× Prisma's speed, and faster than Prisma in 7 of 9.
Where it isn't first we say so: Knex leads bulk inserts, lists and relations, and
Prisma 7 leads under concurrency.

The suite is fully reproducible — run it yourself:

```bash
git clone https://github.com/Dbcube/benchmarks && cd benchmarks
npm install && npm run db:up && npm run prepare:db && npx prisma generate && npm run bench
```

Full table & methodology → **[dbcube.dev/performance/benchmarks](https://dbcube.dev/performance/benchmarks)**

## The CLI

```bash
npx dbcube init                # scaffold a project
npx dbcube run table:fresh     # create tables from .cube files
npx dbcube run table:alter     # apply a .alter.cube (keeps data)
npx dbcube run seeder:add      # run a .seeder.cube
npx dbcube generate            # regenerate dbcube/types.ts
npx dbcube run pull            # introspect an existing DB into .cube files
npx dbcube migrate:rollback    # roll back the last migration
npx dbcube doctor              # health checks
```

## Try it locally

This repo ships a Docker setup and a runnable starter so you can try Dbcube in
under a minute:

```bash
git clone https://github.com/Dbcube/Dbcube && cd Dbcube
./scripts/db.sh up postgres            # start a local Postgres
cd examples/quickstart
npm install && npm run setup && npm start
```

## What's in this repo

Everything that makes up Dbcube lives here: the TypeScript packages, the Rust
engines, the editor extensions and the end-to-end tests.

```
dbcube/
├── packages/
│   ├── dbcube/            the all-in-one package you install (`npm install dbcube`)
│   ├── query-builder/     the fluent query API
│   ├── schema-builder/    `.cube` schema parsing and validation
│   ├── core/              engine bridge, binaries and connection management
│   ├── cli/               the `dbcube` command-line tool
│   ├── ai/ vector/ rag/   embeddings, vector columns and retrieval (RAG)
│   └── studio/            a local visual browser for your databases
├── engines/
│   ├── query-engine/      Rust: runs queries, pools connections (napi addon + FFI + daemon)
│   └── schema-engine/     Rust: applies `.cube` schemas, migrations, seeders, triggers
├── extensions/            VS Code: `.cube` formatter/highlighting and snippets
├── tests/e2e/             end-to-end suite against SQLite, PostgreSQL, MySQL and MongoDB
├── examples/quickstart/   a minimal, runnable Dbcube app
├── docker/ · scripts/     local databases and release tooling
└── legacy/                retired tools, kept for reference
```

See [ARCHITECTURE.md](./ARCHITECTURE.md) for how the pieces fit together.

## Build from source

You need [Bun](https://bun.sh) and, for the engines, a stable
[Rust toolchain](https://rustup.rs).

```bash
git clone https://github.com/Dbcube/Dbcube && cd Dbcube
bun install
bun run build           # all TypeScript packages, in dependency order
bun run engines:build   # the Rust engines (optional: npm installs prebuilt ones)
```

Run the end-to-end suite against real databases:

```bash
docker compose -f tests/e2e/docker-compose.yml up -d --wait
cd tests/e2e && node e2e.js postgres   # or sqlite | mysql | mongodb
```

[engines/README.md](./engines/README.md) explains how to use a locally built
engine and how release binaries are produced.

## Ecosystem

| Repo | What |
|---|---|
| [examples](https://github.com/Dbcube/examples) | Runnable examples + real-world use cases (blog, checkout, auth, dashboard) |
| [benchmarks](https://github.com/Dbcube/benchmarks) | Reproducible benchmark suite vs Prisma/Drizzle/TypeORM/Knex |
| [skills](https://github.com/Dbcube/skills) | Official Claude Code skill — native Dbcube support in your editor |

## Editor & AI tooling

- **VS Code** — install the Dbcube extension for `.cube` highlighting and validation.
- **Claude Code** — `​/plugin marketplace add Dbcube/skills` then `​/plugin install dbcube@dbcube` for native, accurate Dbcube assistance.

## Community & support

- 💬 **Discussions / questions** → [GitHub Discussions](https://github.com/Dbcube/Dbcube/discussions)
- 🐛 **Bug reports** → [open an issue](https://github.com/Dbcube/Dbcube/issues/new/choose)
- 💡 **Feature requests** → [open an issue](https://github.com/Dbcube/Dbcube/issues/new/choose)
- 📖 **Docs** → [dbcube.dev](https://dbcube.dev)

If Dbcube is useful to you, please **★ star the repo** — it genuinely helps.

## Contributing

We welcome contributions! See [CONTRIBUTING.md](./CONTRIBUTING.md) to get set up,
[docs/WORKFLOW.md](./docs/WORKFLOW.md) for how we work together (branches, PRs,
reviews, releases), [GOVERNANCE.md](./GOVERNANCE.md) for roles, and our
[Code of Conduct](./CODE_OF_CONDUCT.md).

## Security

Found a vulnerability? Please report it privately — see [SECURITY.md](./SECURITY.md).

## License

Dbcube is open source under the [Apache License 2.0](./LICENSE) — the
TypeScript packages, the CLI **and the Rust engines** alike. You can use it in
personal and commercial projects, modify it and redistribute it under the terms
of the license.

The prebuilt engine binaries downloaded on install are compiled from
[`engines/`](./engines) in this repository; each release publishes its SHA-256
checksums so you can verify them.

"Dbcube" and the Dbcube logo are trademarks of the Dbcube project; see
[NOTICE](./NOTICE).
