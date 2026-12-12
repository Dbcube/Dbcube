# Governance

Dbcube is an open source project under the [Apache License 2.0](./LICENSE).
This document explains who decides what and how to take on more responsibility.

## Roles

**Contributors**: anyone who opens an issue, answers a discussion, reviews a PR
or sends code or docs. No permission needed.

**Triagers**: regular contributors who help label issues, reproduce bugs and
moderate Discussions. They have the GitHub *Triage* role.

**Maintainers**: review and merge PRs, publish releases and set direction for
the areas they own (listed in [`.github/CODEOWNERS`](./.github/CODEOWNERS)).
They have the GitHub *Maintain* or *Admin* role.

**Lead maintainer**: has the final say when maintainers can't reach agreement,
and owns the project's name, domain and release credentials.

## How decisions are made

- **Day-to-day changes** (fixes, docs, small features): one maintainer's
  approval on the PR is enough.
- **Public API changes, new packages, new database drivers, dependency
  additions to the engines**: discussed in an issue first; needs approval
  from a maintainer of that area.
- **Breaking changes and major versions**: proposed in an issue or a Discussion
  labelled `breaking`, open for comments for at least 7 days, then decided by
  the maintainers.
- We aim for consensus. If it can't be reached, the lead maintainer decides
  and writes down why.

## Becoming a triager or maintainer

There is no application form. Maintainers invite people who have shown, over a
few months, sustained and good-quality contributions: reviewed PRs, merged
code, helpful answers in Discussions, and good judgement. Any maintainer can
propose someone; the invitation goes out if no other maintainer objects within
a week.

Maintainers who are inactive for six months may be moved to *emeritus*, with
thanks, and can return whenever they want.

## Code of Conduct

Everyone in the project follows the [Code of Conduct](./CODE_OF_CONDUCT.md).
Maintainers enforce it.

## Trademark

The code is Apache 2.0; the **Dbcube** name and logo are not licensed by it.
See [NOTICE](./NOTICE).
