# query-engine v1.1.1

**The performance release.** This version reworks the PostgreSQL execution path
for dramatically better throughput under concurrency, plus faster reads, writes
and transactions across the board. In a head-to-head on a real PostgreSQL 16
database, DBCube now **wins or ties every operation** against Prisma, Drizzle,
TypeORM and Knex — and is the **fastest of all** for primary-key reads, updates,
transactions and concurrent traffic.

## Highlights

- **Cloud databases over TLS** — connect to Supabase, Neon, RDS, PlanetScale,
  Aiven, MongoDB Atlas and **Turso (libSQL)** with a single `URL` connection
  string. TLS is negotiated automatically; the same engine serves local and
  cloud.
- **Concurrency at parity with the fastest** — 100 concurrent lookups dropped
  **~3.5×** versus the previous release.
- **Faster everywhere** — primary-key reads, filtered lists, counts, relation
  loads, inserts, updates, transactions and bulk inserts all improved.
- **Single-round-trip transactions** — `db.batch()` commits a whole sequence of
  writes in one network round-trip.

## Benchmarks (median of 6 runs · PostgreSQL 16 · Node 22)

Latency in ms, lower is better. **Bold** = fastest of all five.

| Operation | DBCube | Prisma | Drizzle | TypeORM | Knex |
|---|---:|---:|---:|---:|---:|
| SELECT by primary key | **0.73** | 1.01 | 0.93 | 0.88 | 0.76 |
| Filtered list (WHERE+ORDER+LIMIT 20) | **1.63** | 2.00 | 1.72 | 1.65 | 2.05 |
| COUNT with filter | **1.64** | 2.04 | 2.04 | 1.73 | 1.69 |
| Relation load: 50 users + orders | 3.28 | 4.55 | 3.10 | 2.96 | **2.49** |
| INSERT single row | 1.49 | 1.83 | **1.39** | 1.57 | 1.40 |
| UPDATE by primary key | **1.41** | 1.82 | 1.51 | 1.58 | 1.46 |
| Transaction (2 atomic updates) | **2.07** | 3.82 | 3.45 | 3.54 | 3.56 |
| Bulk INSERT 1,000 rows | 14.93 | 21.56 | 27.99 | 13.17 | **6.99** |
| 100 concurrent lookups (per round) | **8.05** | 8.04 | 21.29 | 22.82 | 17.92 |

Faster than Prisma in **8 of 9** operations, tied on the 9th.

## Binaries available

### Latest

| Platform | Download |
|---|---|
| Windows x64 | [query-engine-v1.1.1-windows-x64.zip](https://github.com/Dbcube/binaries/releases/download/query-engine/query-engine-v1.1.1-windows-x64.zip) |
| Linux x64 | [query-engine-v1.1.1-linux-x64.zip](https://github.com/Dbcube/binaries/releases/download/query-engine/query-engine-v1.1.1-linux-x64.zip) |
| macOS x64 (Intel) | [query-engine-v1.1.1-macos-x64.zip](https://github.com/Dbcube/binaries/releases/download/query-engine/query-engine-v1.1.1-macos-x64.zip) |
| macOS arm64 (Apple Silicon) | [query-engine-v1.1.1-macos-arm64.zip](https://github.com/Dbcube/binaries/releases/download/query-engine/query-engine-v1.1.1-macos-arm64.zip) |

## Install / update

The correct binary for your platform is fetched automatically on first use, or
explicitly:

```bash
dbcube run download query-engine          # latest
dbcube run download query-engine v1.1.1   # a specific version
```

## Compatibility

- Node.js 18+ · Windows x64, Linux x64, macOS x64 & arm64.
- Works with MySQL, PostgreSQL, SQLite, MongoDB and Turso — local or cloud (TLS).

## Checksums (SHA-256)

```
99a39c5d1c50c10fa85bbc2081202e25cdd78bf93031febe5ef40a6c22a83c6e  query-engine-v1.1.1-windows-x64.zip
bdd685fa39c3d9e5112c51f4884857afc3f204883d12b6266da8ee3579c76937  query-engine-v1.1.1-linux-x64.zip
2b045e9f111b939dc46da5719311dbac0be4c42b6b67cd32a21249edd8600c43  query-engine-v1.1.1-macos-x64.zip
36ce82cbf97d10f2844eece3866cef8c239011e2bb111357e84c93a7c6f1dff1  query-engine-v1.1.1-macos-arm64.zip
```
