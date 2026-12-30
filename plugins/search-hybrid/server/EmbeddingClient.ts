import type { EmbeddingConfig } from "./config";

/**
 * Checks whether a value is a plain object record.
 *
 * @param value the value to inspect.
 * @returns true when the value is a non-null object.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Converts an unknown array value into a numeric vector.
 *
 * @param value the value to convert.
 * @returns the numeric vector.
 * @throws if any element is not a finite number.
 */
function toNumberArray(value: unknown): number[] {
  if (!Array.isArray(value)) {
    throw new Error("Embedding response entry is not an array");
  }
  return value.map((item) => {
    if (typeof item !== "number" || !Number.isFinite(item)) {
      throw new Error("Embedding response contains a non-numeric value");
    }
    return item;
  });
}

/**
 * Extracts embedding vectors from an OpenAI-compatible embeddings response.
 *
 * @param json the parsed response body.
 * @returns the list of embedding vectors.
 * @throws if the response is malformed.
 */
function extractVectors(json: unknown): number[][] {
  if (!isRecord(json)) {
    throw new Error("Embedding response is not an object");
  }
  if (!Array.isArray(json.data)) {
    throw new Error("Embedding response is missing data");
  }
  return json.data.map((entry) => {
    if (!isRecord(entry)) {
      throw new Error("Embedding response item is not an object");
    }
    return toNumberArray(entry.embedding);
  });
}

/**
 * Normalizes an embedding vector to the configured dimensions and
 * L2-normalizes it for cosine similarity.
 *
 * @param vector the raw embedding vector.
 * @param dimensions the target number of dimensions.
 * @returns the truncated and normalized vector.
 * @throws if the raw vector is shorter than the target dimensions.
 */
export function normalizeVector(vector: number[], dimensions: number) {
  if (vector.length < dimensions) {
    throw new Error(
      `Embedding vector has ${vector.length} dimensions, expected at least ${dimensions}`
    );
  }
  const sliced = vector.slice(0, dimensions);
  const norm = Math.sqrt(sliced.reduce((sum, value) => sum + value * value, 0));
  if (!norm) {
    return sliced;
  }
  return sliced.map((value) => value / norm);
}

/**
 * Formats a vector as a PostgreSQL pgvector literal.
 *
 * @param vector the numeric vector.
 * @returns the pgvector string literal.
 */
export function formatVector(vector: number[]): string {
  return `[${vector.join(",")}]`;
}

/**
 * Client for the configured OpenAI-compatible embedding service.
 */
export default class EmbeddingClient {
  private readonly config: EmbeddingConfig;

  /**
   * Creates an embedding client.
   *
   * @param config the embedding service configuration.
   */
  constructor(config: EmbeddingConfig) {
    this.config = config;
  }

  /**
   * Embeds document chunks in batches.
   *
   * @param texts the chunk texts to embed.
   * @returns the embedding vectors in the same order as texts.
   */
  async embedDocuments(texts: string[]): Promise<number[][]> {
    const vectors: number[][] = [];
    for (let index = 0; index < texts.length; index += this.config.batchSize) {
      const batch = texts.slice(index, index + this.config.batchSize);
      const embedded = await this.request(batch);
      vectors.push(...embedded);
    }
    return vectors;
  }

  /**
   * Embeds a single search query.
   *
   * @param query the user search query.
   * @returns the normalized query embedding.
   */
  async embedQuery(query: string): Promise<number[]> {
    const [vector] = await this.request([query]);
    if (!vector) {
      throw new Error("Embedding service returned no vector for query");
    }
    return vector;
  }

  /**
   * Sends one batch of texts to the embedding service with one retry.
   *
   * @param batch the texts to embed.
   * @returns the normalized embedding vectors.
   * @throws if the request fails or the response is malformed.
   */
  private async request(batch: string[]): Promise<number[][]> {
    const url = `${this.config.baseUrl}/embeddings`;
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (process.env.EMBEDDING_API_KEY) {
      headers.Authorization = `Bearer ${process.env.EMBEDDING_API_KEY}`;
    }
    const body = { model: this.config.model, input: batch };

    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await fetch(url, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(this.config.timeoutMs),
        });
        if (!response.ok) {
          const text = (await response.text()).slice(0, 200);
          throw new Error(
            `Embedding request failed with status ${response.status}: ${text}`
          );
        }
        const json: unknown = await response.json();
        const vectors = extractVectors(json);
        if (vectors.length !== batch.length) {
          throw new Error(
            `Embedding service returned ${vectors.length} vectors for ${batch.length} inputs`
          );
        }
        return vectors.map((vector) =>
          normalizeVector(vector, this.config.dimensions)
        );
      } catch (err) {
        lastError = err;
        if (attempt === 0) {
          await new Promise((resolve) => setTimeout(resolve, 300));
        }
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error("Embedding request failed");
  }
}
