# @dbcube/vector

Portable **vector-store abstraction** for [Dbcube](https://dbcube.dev). One
`VectorStore` interface — with an explicit **capability map** — over pgvector,
Qdrant, Pinecone, Weaviate and Milvus, plus an in-memory reference store. This is
the L1 storage/search layer of the Dbcube **Data + AI ORM**.

> Storage & search only. Turning text into vectors is the AI layer's job
> (`@dbcube/ai`); orchestration composes the two. Zero runtime dependencies.

## The contract

```ts
import { InMemoryVectorStore } from "@dbcube/vector";

const store = new InMemoryVectorStore();

await store.createCollection({ name: "docs", dimension: 1536, metric: "cosine" });

await store.upsert("docs", [
  { id: 1, vector: [/* 1536 numbers */], payload: { lang: "es", price: 50 } },
]);

const hits = await store.query("docs", {
  vector: [/* query embedding */],
  topK: 10,
  minScore: 0.8,
  filter: { lang: "es", price: { lt: 100 } },
});
// hits: { id, score, payload? }[]  — score is normalized so HIGHER = more similar
```

## Scores are normalized (higher = more similar)

So `topK` and `minScore` mean the same thing regardless of metric/backend:

| Metric | Score |
|---|---|
| `cosine` | cosine similarity, `[-1, 1]` |
| `dotProduct` | raw dot product (unbounded) |
| `euclidean` | `1 / (1 + L2 distance)`, `(0, 1]` |

## Capability map

Backends declare what they can do; higher layers branch on it and degrade
gracefully instead of failing opaquely:

```ts
store.capabilities;
// { metrics, filtering, hybrid, namedVectors, deleteByFilter, serverSide, maxDimension? }
```

## Portable filter AST

```ts
{ lang: "es" }                          // equality
{ price: { gte: 10, lt: 100 } }         // range
{ status: { in: ["active", "trial"] } } // membership
{ or: [{ lang: "es" }, { lang: "pt" }] }// boolean
```

## Backends

| Backend | Status |
|---|---|
| `memory` (reference) | ✅ built |
| `pgvector` | ✅ built — runs through Dbcube's existing `db.raw()` (daemon + pools), zero engine changes |
| `qdrant` | ✅ built — pure REST, absorbs Qdrant's id (u64/UUID) and fixed-metric quirks invisibly |
| `pinecone` / `weaviate` / `milvus` | ⬜ planned (same pattern; Pinecone needs a cloud API key) |

### PgVectorStore in one line

```ts
import dbcube from "dbcube";
import { PgVectorStore } from "@dbcube/vector";

const store = new PgVectorStore({ executor: dbcube.database("app") }); // db.raw() IS the executor
```

Every real backend must behave observably like `InMemoryVectorStore`.

## License

[Apache-2.0](https://github.com/Dbcube/Dbcube/blob/main/LICENSE)
