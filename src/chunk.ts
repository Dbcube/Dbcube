/**
 * Deterministic character-window chunking with overlap. Simple and predictable
 * (word/sentence-aware splitting is a later refinement). `overlap` preserves
 * context across chunk boundaries so retrieval doesn't lose sentences that
 * straddle a cut.
 */
export function chunkText(text: string, size = 800, overlap = 100): string[] {
  const clean = text.replace(/\r\n/g, "\n").trim();
  if (!clean) return [];
  if (clean.length <= size) return [clean];

  const step = Math.max(1, size - Math.max(0, overlap));
  const chunks: string[] = [];
  for (let i = 0; i < clean.length; i += step) {
    const piece = clean.slice(i, i + size).trim();
    if (piece) chunks.push(piece);
    if (i + size >= clean.length) break;
  }
  return chunks;
}
