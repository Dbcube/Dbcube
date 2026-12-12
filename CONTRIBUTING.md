# Contributing to Dbcube

Thanks for your interest in improving Dbcube! 🧊

This repository holds all of Dbcube: the TypeScript packages, the Rust engines,
the editor extensions and the end-to-end tests. Code, docs and examples are all
open to contributions.

## Ways to contribute

- **⭐ Star the repo** — it genuinely helps others discover Dbcube.
- **🐛 Report bugs** — open a [bug report](https://github.com/Dbcube/Dbcube/issues/new/choose)
  with a minimal reproduction (the smaller, the faster we can fix it).
- **💡 Request features** — open a feature request describing the problem you're
  trying to solve, not just the solution.
- **📖 Improve the docs** — the docs site lives at
  [dbcube.dev](https://dbcube.dev); typos and clarifications are very welcome.
- **🧩 Add an example** — real-world examples live in
  [Dbcube/examples](https://github.com/Dbcube/examples).
- **🛠️ Send a fix or a feature** — see [Development](#development) below.
- **💬 Help others** — answer questions in
  [Discussions](https://github.com/Dbcube/Dbcube/discussions).

## Filing a great bug report

A good report includes:

1. **What you did** — a minimal code/`.cube` snippet that reproduces it.
2. **What you expected** vs **what happened** (full error message and stack).
3. **Environment** — Dbcube version (`npx dbcube version`), database engine and
   version, OS, Node version.

## Development

You need [Bun](https://bun.sh), Node.js 18+, Docker (for the test databases) and,
if you touch the engines, a stable [Rust toolchain](https://rustup.rs).

```bash
bun install
bun run build                       # TypeScript packages
bun run engines:build               # Rust engines
docker compose -f tests/e2e/docker-compose.yml up -d --wait
cd tests/e2e && node e2e.js postgres   # sqlite | postgres | mysql | mongodb
```

Where things live:

| You want to change… | Look in |
|---|---|
| The query API (`db.table(...)`, relations, transactions) | `packages/query-builder` |
| How queries run, connection pooling, drivers | `engines/query-engine` |
| `.cube` files, migrations, seeders, triggers | `packages/schema-builder`, `engines/schema-engine` |
| The `dbcube` command | `packages/cli` |
| Binary download, config loading, engine bridge | `packages/core` |
| Embeddings, vector search, RAG | `packages/ai`, `packages/vector`, `packages/rag` |

[engines/README.md](./engines/README.md) explains how to load a locally built
engine into a project.

## Pull requests

1. Comment on the issue you want to take, so work isn't duplicated.
2. Branch from `main` (`fix/pool-reconnect`, `docs/typo-in-readme`).
3. Keep the change focused; add or update tests when you change behaviour.
4. Make sure `bun run build` and `bun run test` pass, and run the e2e suite for
   the engines you touched.
5. Open a PR with a [Conventional Commits](https://www.conventionalcommits.org)
   title (`fix(query-engine): …`) and fill in the template. CI runs the same checks.

The full team process (commit format, reviews, labels, triage, releases) is in
[docs/WORKFLOW.md](./docs/WORKFLOW.md). Roles and decision-making are in
[GOVERNANCE.md](./GOVERNANCE.md).

By contributing, you agree that your contributions are licensed under the
[Apache License 2.0](./LICENSE), the same license as the project (section 5 of
the license).

## Code of Conduct

This project follows our [Code of Conduct](./CODE_OF_CONDUCT.md). By
participating, you are expected to uphold it.
