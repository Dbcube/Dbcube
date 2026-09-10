import type { Filter, FieldCondition, FilterValue } from "./types";

/**
 * Evaluate the portable filter AST against a record's payload. Backends that
 * support server-side filtering translate this AST to their native language;
 * the in-memory store (and any backend without native filtering) uses this.
 */
export function matchesFilter(payload: Record<string, unknown> | undefined, filter?: Filter): boolean {
  if (!filter) return true;
  const f = filter as Record<string, unknown>;

  if (Array.isArray(f.and)) return (f.and as Filter[]).every((sub) => matchesFilter(payload, sub));
  if (Array.isArray(f.or)) return (f.or as Filter[]).some((sub) => matchesFilter(payload, sub));

  // Otherwise: a map of field -> condition, ANDed together.
  for (const field of Object.keys(f)) {
    const cond = f[field] as FieldCondition;
    const value = payload ? payload[field] : undefined;
    if (!matchesCondition(value, cond)) return false;
  }
  return true;
}

function matchesCondition(value: unknown, cond: FieldCondition): boolean {
  // Bare value → equality.
  if (cond === null || typeof cond !== "object") {
    return value === cond;
  }
  const c = cond as Exclude<FieldCondition, FilterValue>;

  if ("eq" in c && c.eq !== undefined && value !== c.eq) return false;
  if ("ne" in c && c.ne !== undefined && value === c.ne) return false;
  if ("in" in c && c.in !== undefined && !c.in.includes(value as FilterValue)) return false;
  if ("nin" in c && c.nin !== undefined && c.nin.includes(value as FilterValue)) return false;

  if (typeof value === "number") {
    if (c.gt !== undefined && !(value > c.gt)) return false;
    if (c.gte !== undefined && !(value >= c.gte)) return false;
    if (c.lt !== undefined && !(value < c.lt)) return false;
    if (c.lte !== undefined && !(value <= c.lte)) return false;
  } else if (c.gt !== undefined || c.gte !== undefined || c.lt !== undefined || c.lte !== undefined) {
    // A range operator was requested on a non-numeric value → no match.
    return false;
  }

  return true;
}
