# How we work together

This is the day-to-day process for everyone who works on Dbcube: maintainers,
regular contributors and first-timers. [CONTRIBUTING.md](../CONTRIBUTING.md)
covers setup; [GOVERNANCE.md](../GOVERNANCE.md) covers roles and decisions.

## Where conversations happen

| Need | Place |
|---|---|
| A question about using Dbcube | [Discussions → Q&A](https://github.com/Dbcube/Dbcube/discussions/categories/q-a) |
| An idea that isn't a concrete task yet | [Discussions → Ideas](https://github.com/Dbcube/Dbcube/discussions/categories/ideas) |
| Something you built with Dbcube | [Discussions → Show and tell](https://github.com/Dbcube/Dbcube/discussions/categories/show-and-tell) |
| Release notes and project news | [Discussions → Announcements](https://github.com/Dbcube/Dbcube/discussions/categories/announcements) |
| A reproducible bug | [Issues → Bug report](https://github.com/Dbcube/Dbcube/issues/new/choose) |
| A concrete, agreed-on piece of work | Issue, then a pull request |
| A security problem | [Private advisory](https://github.com/Dbcube/Dbcube/security/advisories/new), never a public issue |

Rule of thumb: **discuss in Discussions, track work in Issues, change code in PRs.**
An idea becomes an issue once a maintainer agrees on the direction.

## From idea to merged code

1. **Pick or open an issue.** Comment "I'd like to take this" so two people
   don't do the same work. A maintainer assigns it to you. Unsure where to start?
   Look for [`good first issue`](https://github.com/Dbcube/Dbcube/labels/good%20first%20issue).
2. **Agree on the approach first** for anything bigger than a bug fix: a short
   comment on the issue saves a rewritten PR. Breaking changes and new public
   APIs need a maintainer's OK before coding.
3. **Branch from `main`.** Name it `type/short-description`:
   `fix/pg-reconnect`, `feat/mysql-json-path`, `docs/relations-guide`.
4. **Open a draft PR early** if you want feedback while you work.
5. **Mark it ready** when CI is green and the template is filled in.
6. **Review**, then a maintainer **squash-merges** it. The PR title becomes
   the commit message on `main`.

`main` is protected: every change goes through a PR with passing CI.
Nobody pushes to `main` directly.

## Commits and PR titles

We use [Conventional Commits](https://www.conventionalcommits.org):

```
type(scope): short summary in the imperative

feat(query-builder): add whereJsonContains
fix(query-engine): reopen Postgres connections closed by the server
docs(schema-builder): document vector index options
```

- **type**: `feat`, `fix`, `perf`, `refactor`, `docs`, `test`, `build`, `ci`, `chore`.
- **scope**: the folder name: `core`, `query-builder`, `schema-builder`, `cli`,
  `dbcube`, `ai`, `vector`, `rag`, `studio`, `query-engine`, `schema-engine`,
  `vscode-formatter`, `vscode-snippets`, `e2e`.
- Breaking change: add `!` after the scope (`feat(core)!: …`) and explain the
  migration in the PR.

Commits inside your branch can be messy; the squash merge keeps `main` clean.

## Reviews

**As an author**

- Keep PRs small. Over ~400 changed lines, consider splitting.
- Explain *why* in the description; reviewers can read *what* in the diff.
- Answer every comment, either with a change or a reason. Resolve a thread
  only after the reviewer is satisfied.

**As a reviewer**

- First answer within **3 working days**. If you can't review, say so.
- Separate blocking from non-blocking: prefix suggestions with `nit:`.
- Approve when it's correct, tested and maintainable, not when it's how you
  would have written it.
- Changes to `engines/` or public APIs need review from a maintainer of that area
  (see [`.github/CODEOWNERS`](../.github/CODEOWNERS)).

## Labels

| Label | Meaning |
|---|---|
| `bug`, `enhancement`, `docs`, `performance` | Kind of work |
| `area: …` | Which part of the repo (`area: query-engine`, `area: cli`, …) |
| `db: …` | Database-specific (`db: postgres`, `db: mysql`, `db: sqlite`, `db: mongodb`) |
| `good first issue` | Small, well-defined, a good entry point |
| `help wanted` | Maintainers would welcome a PR |
| `needs-triage` | New, not reviewed yet |
| `needs-repro` | Waiting for a reproduction from the reporter |
| `breaking` | Will require a major version |

**Triage**: a maintainer looks at new issues weekly, adds labels, and either asks
for details (`needs-repro`), closes duplicates, or marks it ready to work on.

## Releases

Two version lines move independently:

- **npm packages** (`dbcube`, `@dbcube/*`): 6.x, semantic versioning.
- **Rust engines** (`query-engine`, `schema-engine`): 2.x, published as
  binaries on [Dbcube/binaries](https://github.com/Dbcube/binaries).

Only maintainers publish. The process lives in `scripts/`:
`package-binaries.sh` builds every platform, `publish-release.sh` uploads
binaries, then npm, then the manifest, in that order. Release notes are posted
in Discussions → Announcements.

## CI

Every PR runs [`.github/workflows/ci.yml`](../.github/workflows/ci.yml):
TypeScript build and tests, the Rust engines, and the e2e suite against SQLite,
PostgreSQL, MySQL and MongoDB. A red CI blocks the merge; if a failure looks
unrelated to your change, say so in the PR and a maintainer will look.
