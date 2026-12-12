import type { Metric } from "./types";

/**
 * Similarity math. Every function here returns a **normalized similarity** where
 * HIGHER = MORE SIMILAR, so `topK` and `minScore` mean the same thing across all
 * metrics (the ORM API stays uniform regardless of backend/metric):
 *
 *   - cosine     → cosine similarity in [-1, 1]
 *   - dotProduct → raw dot product (unbounded)
 *   - euclidean  → 1 / (1 + L2 distance) in (0, 1]
 */

export function dot(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!;
  return s;
}

export function norm(a: number[]): number {
  return Math.sqrt(dot(a, a));
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const denom = norm(a) * norm(b);
  return denom === 0 ? 0 : dot(a, b) / denom;
}

export function l2Distance(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i]! - b[i]!;
    s += d * d;
  }
  return Math.sqrt(s);
}

/** Normalized similarity (higher = closer) for the given metric. */
export function similarity(metric: Metric, a: number[], b: number[]): number {
  switch (metric) {
    case "cosine":
      return cosineSimilarity(a, b);
    case "dotProduct":
      return dot(a, b);
    case "euclidean":
      return 1 / (1 + l2Distance(a, b));
    default: {
      const _exhaustive: never = metric;
      throw new Error(`Unknown metric: ${String(_exhaustive)}`);
    }
  }
}

/** Guard: a vector must match the collection's locked dimension. */
export function assertDimension(vector: number[], dimension: number, where: string): void {
  if (vector.length !== dimension) {
    throw new Error(
      `${where}: vector has dimension ${vector.length} but the collection expects ${dimension}. ` +
        `Embedding dimension is locked per collection — re-embed if you changed the model.`
    );
  }
}
