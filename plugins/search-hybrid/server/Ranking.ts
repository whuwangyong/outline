/** Constant used by Reciprocal Rank Fusion. */
export const RRF_K = 60;

/** Maximum characters included in a vector result snippet. */
const SNIPPET_LENGTH = 250;

/** A full-text search candidate. */
export interface FullTextCandidate<T extends { id: string }> {
  /** Document returned by full-text search. */
  document: T;
  /** Optional contextual snippet from full-text search. */
  context?: string;
}

/** A vector search candidate. */
export interface VectorCandidate<T extends { id: string }> {
  /** Document returned by vector search. */
  document: T;
  /** One-based vector rank of the document. */
  rank: number;
  /** Matched chunk used to build a fallback snippet. */
  hit?: { content: string };
}

/** A fused search result. */
export interface FusedResult<T extends { id: string }> {
  /** Fused document. */
  document: T;
  /** Reciprocal rank fusion score. */
  ranking: number;
  /** Preferred full-text context, or a snippet from the matched vector chunk. */
  context?: string;
}

/**
 * Builds a short plain-text snippet from a matched chunk.
 *
 * @param hit the matched chunk, if any.
 * @returns the snippet, or undefined when there is no usable chunk text.
 */
export function buildChunkSnippet(
  hit: { content: string } | undefined
): string | undefined {
  if (!hit) {
    return undefined;
  }
  const text = hit.content.replace(/\s+/g, " ").trim();
  if (!text) {
    return undefined;
  }
  return text.length > SNIPPET_LENGTH
    ? `${text.slice(0, SNIPPET_LENGTH)}…`
    : text;
}

/**
 * Computes the Reciprocal Rank Fusion score for a document's ranks.
 *
 * @param fullTextRank one-based full-text rank, when present.
 * @param vectorRank one-based vector rank, when present.
 * @returns the combined RRF score.
 */
export function rrfScore(
  fullTextRank: number | undefined,
  vectorRank: number | undefined
): number {
  return (
    (fullTextRank ? 1 / (RRF_K + fullTextRank) : 0) +
    (vectorRank ? 1 / (RRF_K + vectorRank) : 0)
  );
}

/**
 * Fuses full-text and vector candidates with Reciprocal Rank Fusion. Documents
 * found by both retrievers score higher than documents found by only one,
 * full-text context is preferred when available, and vector-only results use
 * the matched chunk as context.
 *
 * @param fullTextResults full-text candidates in their original ranked order.
 * @param vectorResults vector candidates in their original ranked order.
 * @returns fused candidates sorted by descending score.
 */
export function fuseRankings<T extends { id: string }>(
  fullTextResults: FullTextCandidate<T>[],
  vectorResults: VectorCandidate<T>[]
): FusedResult<T>[] {
  const candidates = new Map<
    string,
    {
      document: T;
      fullTextRank?: number;
      vectorRank?: number;
      fullTextContext?: string;
      vectorHit?: { content: string };
    }
  >();

  fullTextResults.forEach((result, index) => {
    candidates.set(result.document.id, {
      document: result.document,
      fullTextRank: index + 1,
      fullTextContext: result.context,
    });
  });

  for (const entry of vectorResults) {
    const existing = candidates.get(entry.document.id);
    if (existing) {
      existing.vectorRank = entry.rank;
      existing.vectorHit = entry.hit;
    } else {
      candidates.set(entry.document.id, {
        document: entry.document,
        vectorRank: entry.rank,
        vectorHit: entry.hit,
      });
    }
  }

  return Array.from(candidates.values())
    .map((candidate) => ({
      document: candidate.document,
      ranking: rrfScore(candidate.fullTextRank, candidate.vectorRank),
      context:
        candidate.fullTextContext ?? buildChunkSnippet(candidate.vectorHit),
      _fullTextRank: candidate.fullTextRank,
    }))
    .sort(
      (a, b) =>
        b.ranking - a.ranking ||
        (a._fullTextRank ?? Number.MAX_SAFE_INTEGER) -
          (b._fullTextRank ?? Number.MAX_SAFE_INTEGER)
    )
    .map(({ document, ranking, context }) => ({
      document,
      ranking,
      context,
    }));
}
