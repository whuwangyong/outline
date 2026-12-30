import { createContext } from "@server/context";
import Logger from "@server/logging/Logger";
import Document from "@server/models/Document";
import type User from "@server/models/User";
import { QueryHelper } from "@server/storage/QueryHelper";
import type { SearchOptions } from "@server/utils/BaseSearchProvider";
import PostgresSearchProvider from "../../search-postgres/server/PostgresSearchProvider";
import { searchChunksByVector } from "./ChunkStore";
import type { VectorChunkHit } from "./ChunkStore";
import { getEmbeddingConfig } from "./config";
import EmbeddingClient from "./EmbeddingClient";

/** Number of chunks included in a generated answer's context. */
export const RAG_TOP_CHUNKS = 8;

/** RRF constant used to fuse document rankings. */
const RRF_K = 60;

/** Number of documents fetched from full-text search for fusion. */
const CANDIDATE_DOCUMENTS = 50;

/** Number of chunk hits fetched from vector search. */
const VECTOR_CHUNK_POOL = 40;

/** Maximum chunks taken from a single document during the first pass. */
const MAX_CHUNKS_PER_DOCUMENT = 2;

/** A chunk of a document retrieved for question answering. */
export interface RetrievedChunk {
  /** Document the chunk belongs to. */
  document: Document;
  /** Plain text content of the chunk. */
  content: string;
  /** Nearest heading for the chunk. */
  heading?: string;
  /** Fused ranking score of the document. */
  score: number;
}

interface FusedDocument {
  document: Document;
  fullTextRank?: number;
  fullTextContext?: string;
  vectorRank?: number;
  score: number;
}

/**
 * Retrieves accessible document chunks for a question by combining full-text
 * and vector retrieval with Reciprocal Rank Fusion, matching the hybrid search
 * provider's document ranking.
 *
 * @param user the user asking the question.
 * @param query the user's question.
 * @param options search options used for access and filter scoping.
 * @param limit maximum number of chunks to return.
 * @returns the highest ranked chunks with their source documents.
 */
export async function retrieveChunksForUser(
  user: User,
  query: string,
  options: SearchOptions = {},
  limit = RAG_TOP_CHUNKS
): Promise<RetrievedChunk[]> {
  const trimmed = query.trim();
  if (!trimmed) {
    return [];
  }

  const fullText = new PostgresSearchProvider();
  const fullTextResponse = await fullText.searchForUser(user, {
    ...options,
    query: trimmed,
    limit: CANDIDATE_DOCUMENTS,
    offset: 0,
  });

  const config = getEmbeddingConfig();
  let hits: VectorChunkHit[] = [];
  if (config) {
    try {
      const where = await PostgresSearchProvider.buildWhere(user, {
        ...options,
        query: trimmed,
      });
      const whereSql = QueryHelper.whereToSql(Document, where, "documents");
      const embedding = await new EmbeddingClient(config).embedQuery(trimmed);
      hits = await searchChunksByVector({
        whereSql,
        embedding,
        teamId: user.teamId,
        limit: VECTOR_CHUNK_POOL,
      });
    } catch (err) {
      Logger.warn(
        "search-hybrid: RAG vector retrieval failed, falling back to full-text results",
        { error: err instanceof Error ? err.message : String(err) }
      );
    }
  }

  if (!hits.length) {
    return fullTextResponse.results.slice(0, limit).map((result) => ({
      document: result.document,
      content: result.context?.trim() || result.document.title,
      score: result.ranking,
    }));
  }

  const documentIds = Array.from(new Set(hits.map((hit) => hit.documentId)));
  const documents = await Document.findAllWithCtx(createContext({ user }), {
    includeDrafts: true,
    where: { id: documentIds },
  });
  const documentsById = new Map(documents.map((doc) => [doc.id, doc]));

  const hitsByDocument = new Map<string, VectorChunkHit[]>();
  const vectorRankByDocument = new Map<string, number>();
  for (const hit of hits) {
    if (!documentsById.has(hit.documentId)) {
      continue;
    }
    const documentHits = hitsByDocument.get(hit.documentId) ?? [];
    documentHits.push(hit);
    hitsByDocument.set(hit.documentId, documentHits);
    if (!vectorRankByDocument.has(hit.documentId)) {
      vectorRankByDocument.set(hit.documentId, vectorRankByDocument.size + 1);
    }
  }

  const candidates = new Map<string, FusedDocument>();
  fullTextResponse.results.forEach((result, index) => {
    candidates.set(result.document.id, {
      document: result.document,
      fullTextRank: index + 1,
      fullTextContext: result.context,
      score: 0,
    });
  });
  for (const [documentId, vectorRank] of vectorRankByDocument) {
    const document = documentsById.get(documentId);
    if (!document) {
      continue;
    }
    const existing = candidates.get(documentId);
    if (existing) {
      existing.vectorRank = vectorRank;
    } else {
      candidates.set(documentId, {
        document,
        vectorRank,
        score: 0,
      });
    }
  }

  const fused = Array.from(candidates.values())
    .map((candidate) => ({
      ...candidate,
      score:
        (candidate.fullTextRank ? 1 / (RRF_K + candidate.fullTextRank) : 0) +
        (candidate.vectorRank ? 1 / (RRF_K + candidate.vectorRank) : 0),
    }))
    .sort(
      (a, b) =>
        b.score - a.score ||
        (a.fullTextRank ?? Number.MAX_SAFE_INTEGER) -
          (b.fullTextRank ?? Number.MAX_SAFE_INTEGER)
    );

  const chunks: RetrievedChunk[] = [];
  const seen = new Set<string>();
  const perDocumentCount = new Map<string, number>();

  const append = (
    document: Document,
    content: string,
    heading: string | null | undefined,
    score: number
  ) => {
    if (chunks.length >= limit) {
      return;
    }
    const text = content.trim();
    if (!text) {
      return;
    }
    const key = `${document.id}\n${text}`;
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    const chunk: RetrievedChunk = { document, content: text, score };
    if (heading) {
      chunk.heading = heading;
    }
    chunks.push(chunk);
    perDocumentCount.set(
      document.id,
      (perDocumentCount.get(document.id) ?? 0) + 1
    );
  };

  for (const candidate of fused) {
    if (chunks.length >= limit) {
      break;
    }
    const documentHits = hitsByDocument.get(candidate.document.id) ?? [];
    for (const hit of documentHits) {
      if (chunks.length >= limit) {
        break;
      }
      if (
        (perDocumentCount.get(candidate.document.id) ?? 0) >=
        MAX_CHUNKS_PER_DOCUMENT
      ) {
        break;
      }
      append(candidate.document, hit.content, hit.heading, candidate.score);
    }
    if (
      !documentHits.length &&
      candidate.fullTextContext &&
      (perDocumentCount.get(candidate.document.id) ?? 0) === 0
    ) {
      append(
        candidate.document,
        candidate.fullTextContext,
        undefined,
        candidate.score
      );
    }
  }

  if (chunks.length < limit) {
    for (const candidate of fused) {
      if (chunks.length >= limit) {
        break;
      }
      const documentHits = hitsByDocument.get(candidate.document.id) ?? [];
      for (const hit of documentHits) {
        if (chunks.length >= limit) {
          break;
        }
        append(candidate.document, hit.content, hit.heading, candidate.score);
      }
    }
  }

  return chunks;
}
