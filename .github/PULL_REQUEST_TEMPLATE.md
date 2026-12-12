<!--
Thanks for contributing to Dbcube! 🧊
PR title format: Conventional Commits — type(scope): summary
  e.g. fix(query-engine): reconnect after the server closes an idle connection
See docs/WORKFLOW.md for the full process.
-->

## What and why

<!-- What does this PR change, and what problem does it solve? Link the context. -->

Closes #

## Type of change

- [ ] 🐛 Bug fix (non-breaking)
- [ ] ✨ Feature (non-breaking)
- [ ] 💥 Breaking change (users must change code, config or `.cube` files)
- [ ] ⚡ Performance
- [ ] ♻️ Refactor / cleanup (no behaviour change)
- [ ] 📖 Docs, examples or tooling only

## Areas touched

- [ ] `packages/core`
- [ ] `packages/query-builder`
- [ ] `packages/schema-builder`
- [ ] `packages/cli`
- [ ] `packages/dbcube`
- [ ] `packages/ai` / `vector` / `rag`
- [ ] `packages/studio`
- [ ] `engines/query-engine`
- [ ] `engines/schema-engine`
- [ ] `extensions/*`
- [ ] `tests/e2e`, CI or scripts

## How was it tested?

<!-- Commands you ran and what you checked. For engine changes, list the databases. -->

- [ ] `bun run build` passes
- [ ] `bun run test` passes
- [ ] e2e suite (`tests/e2e`) on: <!-- sqlite / postgres / mysql / mongodb -->
- [ ] `cargo test` for the engines I touched

## Breaking changes / migration notes

<!-- If users need to change anything, explain how. Otherwise write "None". -->

None

## Checklist

- [ ] The PR is focused on one thing and the title follows Conventional Commits.
- [ ] I added or updated tests for the behaviour I changed.
- [ ] I updated docs, READMEs or examples if behaviour changed.
- [ ] No secrets, credentials or personal data in the diff.
- [ ] I agree my contribution is licensed under Apache 2.0.
