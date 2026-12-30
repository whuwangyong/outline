import { SearchableModel } from "@shared/types";
import type {
  SearchOptions,
  SearchResponse,
} from "@server/utils/BaseSearchProvider";
import { BaseSearchProvider } from "@server/utils/BaseSearchProvider";
import { createContext } from "@server/context";
import Logger from "@server/logging/Logger";
import Collection from "@server/models/Collection";
import type Comment from "@server/models/Comment";
import Document from "@server/models/Document";
import type Team from "@server/models/Team";
import type User from "@server/models/User";
import { QueryHelper } from "@server/storage/QueryHelper";
import PostgresSearchProvider from "../../search-postgres/server/PostgresSearchProvider";
import {
  deleteDocumentChunks,
  hasDocumentChunks,
  replaceDocumentChunks,
  searchChunksByVector,
} from "./ChunkStore";
import type { VectorChunkHit } from "./ChunkStore";
import { chunkDocument, documentSearchHash } from "./DocumentChunker";
import { getEmbeddingConfig } from "./config";
import type { EmbeddingConfig } from "./config";
import EmbeddingClient from "./EmbeddingClient";
import { fuseRankings } from "./Ranking";

/** Number of candidates fetched from each retriever per search. */
const CANDIDATE_POOL_SIZE = 100;

interface VectorEntry {
  document: Document;
  hit: VectorChunkHit;
  rank: number;
}

/**
 * Indexes a single document's chunks into pgvector. Unchanged documents are
 * skipped using a content hash.
 *
 * @param document the document to index.
 * @returns true when chunks were embedded and replaced.
 */
export async function indexDocument(document: Document): Promise<boolean> {
  const config = getEmbeddingConfig();
  if (!config) {
    return false;
  }

  const chunks = chunkDocument(document);
  if (!chunks.length) {
    await deleteDocumentChunks(document.id);
    return false;
  }

  const contentHash = documentSearchHash(
    config.model,
    config.dimensions,
    document.title,
    chunks
  );
  if (await hasDocumentChunks(document.id, contentHash)) {
    return false;
  }

  const client = new EmbeddingClient(config);
  const embeddings = await client.embedDocuments(
    chunks.map((chunk) => chunk.embedText)
  );
  await replaceDocumentChunks({
    documentId: document.id,
    teamId: document.teamId,
    chunks,
    embeddings,
    contentHash,
  });
  return true;
}

/**
 * Removes all indexed chunks for a document.
 *
 * @param documentId the document ID.
 */
export async function removeDocument(documentId: string): Promise<void> {
  await deleteDocumentChunks(documentId);
}

/**
 * Search provider that combines PostgreSQL full-text search with vector
 * similarity search over document chunks stored in pgvector.
 */
export default class HybridSearchProvider extends BaseSearchProvider {
  id = "hybrid";

  private readonly fullText = new PostgresSearchProvider();

  /**
   * Runs hybrid search for an authenticated user.
   *
   * @param user the user performing the search.
   * @param options search options.
   * @returns search results.
   */
  async searchForUser(
    user: User,
    options: SearchOptions = {}
  ): Promise<SearchResponse> {
    const query = options.query?.trim();
    const config = getEmbeddingConfig();

    if (!query || !config || options.sort || options.direction) {
      return this.fullText.searchForUser(user, options);
    }

    return this.hybridSearchForUser(user, options, query, config);
  }

  /**
   * Runs full-text search for a team (used for shared document search).
   *
   * @param team the team to search within.
   * @param options search options.
   * @returns search results.
   */
  async searchForTeam(
    team: Team,
    options: SearchOptions = {}
  ): Promise<SearchResponse> {
    return this.fullText.searchForTeam(team, options);
  }

  /**
   * Searches document titles for a user.
   *
   * @param user the user performing the search.
   * @param options search options.
   * @returns matching documents.
   */
  async searchTitlesForUser(
    user: User,
    options: SearchOptions = {}
  ): Promise<Document[]> {
    return this.fullText.searchTitlesForUser(user, options);
  }

  /**
   * Searches collections for a user.
   *
   * @param user the user performing the search.
   * @param options search options.
   * @returns matching collections.
   */
  async searchCollectionsForUser(
    user: User,
    options: SearchOptions = {}
  ): Promise<Collection[]> {
    return this.fullText.searchCollectionsForUser(user, options);
  }

  /**
   * Indexes a searchable model. Only documents are embedded.
   *
   * @param model the type of model being indexed.
   * @param item the model instance to index.
   */
  async index(
    model: SearchableModel,
    item: Document | Collection | Comment
  ): Promise<void> {
    if (model !== SearchableModel.Document || !(item instanceof Document)) {
      return;
    }
    await indexDocument(item);
  }

  /**
   * Removes a searchable model from the vector index.
   *
   * @param model the type of model being removed.
   * @param id the ID of the item being removed.
   * @param _teamId the team ID the item belongs to.
   */
  async remove(model: SearchableModel, id: string, _teamId: string) {
    if (model === SearchableModel.Document) {
      await removeDocument(id);
    }
  }

  /**
   * Metadata updates are handled by joining live document rows at query time.
   *
   * @param _model the type of model being updated.
   * @param _id the item ID.
   * @param _metadata the metadata fields to update.
   */
  async updateMetadata(
    _model: SearchableModel,
    _id: string,
    _metadata: Record<string, unknown>
  ) {
    // Permissions, archive state, and collection moves are read from documents
    // at query time, so no chunk update is required.
  }

  /**
   * Performs full-text and vector retrieval in parallel and fuses rankings with
   * Reciprocal Rank Fusion.
   *
   * @param user the user performing the search.
   * @param options search options.
   * @param query the trimmed search query.
   * @param config embedding service configuration.
   * @returns fused and paginated search results.
   */
  private async hybridSearchForUser(
    user: User,
    options: SearchOptions,
    query: string,
    config: EmbeddingConfig
  ): Promise<SearchResponse> {
    const limit = options.limit ?? 15;
    const offset = options.offset ?? 0;
    const poolSize = Math.max(CANDIDATE_POOL_SIZE, limit + offset);

    const fullTextResponse = await this.fullText.searchForUser(user, {
      ...options,
      limit: poolSize,
      offset: 0,
    });

    let vectorEntries: VectorEntry[] = [];
    try {
      vectorEntries = await this.searchVector(
        user,
        options,
        query,
        config,
        poolSize
      );
    } catch (err) {
      Logger.warn(
        "search-hybrid: Vector search failed, falling back to full-text results",
        { error: err instanceof Error ? err.message : String(err) }
      );
    }

    if (!vectorEntries.length) {
      return {
        results: fullTextResponse.results.slice(offset, offset + limit),
        total: fullTextResponse.total,
      };
    }

    const fused = fuseRankings(
      fullTextResponse.results.map((result) => ({
        document: result.document,
        context: result.context,
      })),
      vectorEntries
    );

    return {
      results: fused.slice(offset, offset + limit).map((result) => ({
        ranking: result.ranking,
        context: result.context,
        document: result.document,
      })),
      total: fused.length,
    };
  }

  /**
   * Embeds the query and fetches the most similar accessible document chunks.
   *
   * @param user the user performing the search.
   * @param options search options used for access and filter scoping.
   * @param query the trimmed search query.
   * @param config embedding service configuration.
   * @param poolSize maximum number of distinct documents to return.
   * @returns vector search entries ordered by similarity.
   */
  private async searchVector(
    user: User,
    options: SearchOptions,
    query: string,
    config: EmbeddingConfig,
    poolSize: number
  ): Promise<VectorEntry[]> {
    const where = await PostgresSearchProvider.buildWhere(user, options);
    const whereSql = QueryHelper.whereToSql(Document, where, "documents");
    const client = new EmbeddingClient(config);
    const embedding = await client.embedQuery(query);
    const hits = await searchChunksByVector({
      whereSql,
      embedding,
      teamId: user.teamId,
      limit: poolSize * 2,
    });

    const bestByDocument = new Map<string, VectorChunkHit>();
    for (const hit of hits) {
      if (!bestByDocument.has(hit.documentId)) {
        bestByDocument.set(hit.documentId, hit);
      }
      if (bestByDocument.size >= poolSize) {
        break;
      }
    }

    const documentIds = Array.from(bestByDocument.keys());
    if (!documentIds.length) {
      return [];
    }

    const documents = await Document.findAllWithCtx(createContext({ user }), {
      includeDrafts: true,
      where: { id: documentIds },
    });
    const documentsById = new Map(documents.map((doc) => [doc.id, doc]));

    const entries: VectorEntry[] = [];
    for (const [documentId, hit] of bestByDocument) {
      const document = documentsById.get(documentId);
      if (document) {
        entries.push({ document, hit, rank: entries.length + 1 });
      }
    }
    return entries;
  }
}
