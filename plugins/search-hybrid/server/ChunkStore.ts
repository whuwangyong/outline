import { QueryTypes } from "sequelize";
import { sequelize } from "@server/storage/database";
import type { DocumentChunk } from "./DocumentChunker";
import { formatVector } from "./EmbeddingClient";

/** A vector search hit joined with its chunk content. */
export interface VectorChunkHit {
  /** ID of the document owning the chunk. */
  documentId: string;
  /** Text of the matched chunk. */
  content: string;
  /** Nearest heading for the matched chunk. */
  heading: string | null;
  /** Cosine similarity score between query and chunk. */
  score: number;
}

/** Input for replacing all chunks of a document. */
export interface ReplaceDocumentChunksInput {
  /** Document ID the chunks belong to. */
  documentId: string;
  /** Team ID the document belongs to. */
  teamId: string;
  /** Chunks produced by the document chunker. */
  chunks: DocumentChunk[];
  /** Embedding vectors aligned with chunks. */
  embeddings: number[][];
  /** Content hash of the chunk set. */
  contentHash: string;
}

/**
 * Returns whether a document already has chunks for the given content hash.
 *
 * @param documentId the document ID.
 * @param contentHash the content hash to compare.
 * @returns true when an existing chunk row matches the hash.
 */
export async function hasDocumentChunks(
  documentId: string,
  contentHash: string
): Promise<boolean> {
  const rows = await sequelize.query<{ exists: number }>(
    `SELECT 1 AS exists
     FROM document_chunks
     WHERE "documentId" = :documentId AND "contentHash" = :contentHash
     LIMIT 1`,
    {
      replacements: { documentId, contentHash },
      type: QueryTypes.SELECT,
    }
  );
  return rows.length > 0;
}

/**
 * Replaces all chunks for a document in a single transaction.
 *
 * @param input the document chunks, embeddings, and identifiers.
 */
export async function replaceDocumentChunks(
  input: ReplaceDocumentChunksInput
): Promise<void> {
  const { documentId, teamId, chunks, embeddings, contentHash } = input;

  await sequelize.transaction(async (transaction) => {
    await sequelize.query(
      "SELECT pg_advisory_xact_lock(hashtext(:documentId)::bigint)",
      { replacements: { documentId }, transaction }
    );
    await sequelize.query(
      'DELETE FROM document_chunks WHERE "documentId" = :documentId',
      { replacements: { documentId }, transaction }
    );

    for (let index = 0; index < chunks.length; index++) {
      const chunk = chunks[index];
      const embedding = embeddings[index];
      if (!chunk || !embedding) {
        continue;
      }
      await sequelize.query(
        `INSERT INTO document_chunks (
           "id", "documentId", "teamId", "chunkIndex", "content", "heading",
           "contentHash", "embedding", "createdAt", "updatedAt"
         ) VALUES (
           gen_random_uuid(), :documentId, :teamId, :chunkIndex, :content,
           :heading, :contentHash, CAST(:embedding AS vector), now(), now()
         )`,
        {
          replacements: {
            documentId,
            teamId,
            chunkIndex: index,
            content: chunk.content,
            heading: chunk.heading ?? null,
            contentHash,
            embedding: formatVector(embedding),
          },
          transaction,
        }
      );
    }
  });
}

/**
 * Deletes all chunks belonging to a document.
 *
 * @param documentId the document ID.
 */
export async function deleteDocumentChunks(documentId: string): Promise<void> {
  await sequelize.query(
    'DELETE FROM document_chunks WHERE "documentId" = :documentId',
    { replacements: { documentId } }
  );
}

/**
 * Finds the most similar chunks that satisfy a document WHERE clause.
 *
 * @param options.whereSql SQL predicate over the documents table.
 * @param options.embedding normalized query embedding.
 * @param options.teamId team to scope the search to.
 * @param options.limit maximum number of chunk rows to return.
 * @returns chunk hits ordered by descending cosine similarity.
 */
export async function searchChunksByVector(options: {
  whereSql: string;
  embedding: number[];
  teamId: string;
  limit: number;
}): Promise<VectorChunkHit[]> {
  const { whereSql, embedding, teamId, limit } = options;
  return sequelize.query<VectorChunkHit>(
    `SELECT
       c."documentId" AS "documentId",
       c.content AS "content",
       c.heading AS "heading",
       1 - (c.embedding <=> CAST(:embedding AS vector)) AS "score"
     FROM document_chunks c
     INNER JOIN documents ON documents.id = c."documentId"
     WHERE documents."teamId" = :teamId
       AND (${whereSql})
     ORDER BY c.embedding <=> CAST(:embedding AS vector)
     LIMIT :limit`,
    {
      replacements: {
        embedding: formatVector(embedding),
        teamId,
        limit,
      },
      type: QueryTypes.SELECT,
    }
  );
}
