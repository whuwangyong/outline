/** Number of embedding dimensions stored in document_chunks. */
export const EMBEDDING_DIMENSIONS = 1024;

/** Default embedding model name used when EMBEDDING_MODEL is not set. */
const DEFAULT_MODEL = "bge-m3";

/** Default batch size for indexing requests. */
const DEFAULT_BATCH_SIZE = 16;

/** Default request timeout for embedding calls in milliseconds. */
const DEFAULT_TIMEOUT_MS = 5000;

/** Default generation model name used when LLM_MODEL is not set. */
const DEFAULT_LLM_MODEL = "deepseek-v4-flash";

/** Default request timeout for generation calls in milliseconds. */
const DEFAULT_LLM_TIMEOUT_MS = 60000;

/** Default maximum number of tokens generated per answer. */
const DEFAULT_LLM_MAX_TOKENS = 1000;

/** Default sampling temperature for generation. */
const DEFAULT_LLM_TEMPERATURE = 0.2;

/** Configuration for the embedding service. */
export interface EmbeddingConfig {
  /** Base URL of the OpenAI-compatible embedding service, ending in /v1. */
  baseUrl: string;
  /** Model name to send to the embedding service. */
  model: string;
  /** Embedding vector dimensions (bge-m3 outputs 1024). */
  dimensions: number;
  /** Maximum number of texts sent in one request. */
  batchSize: number;
  /** Timeout for an embedding request in milliseconds. */
  timeoutMs: number;
}

/** Configuration for the generation model service. */
export interface LLMConfig {
  /** Base URL of the OpenAI-compatible chat service, ending in /v1. */
  baseUrl: string;
  /** Optional bearer token for the generation service. */
  apiKey?: string;
  /** Model name to send to the generation service. */
  model: string;
  /** Timeout for a generation request in milliseconds. */
  timeoutMs: number;
  /** Maximum number of tokens to generate. */
  maxTokens: number;
  /** Sampling temperature for generation. */
  temperature: number;
}

/**
 * Returns the embedding service configuration from environment variables, or
 * undefined when semantic search is not configured.
 *
 * @returns the embedding configuration or undefined.
 */
export function getEmbeddingConfig(): EmbeddingConfig | undefined {
  const baseUrl = process.env.EMBEDDING_BASE_URL?.trim().replace(/\/+$/, "");
  if (!baseUrl) {
    return undefined;
  }

  return {
    baseUrl,
    model: process.env.EMBEDDING_MODEL?.trim() || DEFAULT_MODEL,
    dimensions: EMBEDDING_DIMENSIONS,
    batchSize: parsePositiveInt(
      process.env.EMBEDDING_BATCH_SIZE,
      DEFAULT_BATCH_SIZE
    ),
    timeoutMs: parsePositiveInt(
      process.env.EMBEDDING_TIMEOUT_MS,
      DEFAULT_TIMEOUT_MS
    ),
  };
}

/**
 * Returns the generation service configuration from environment variables, or
 * undefined when question answering is not configured.
 *
 * @returns the generation configuration or undefined.
 */
export function getLLMConfig(): LLMConfig | undefined {
  const baseUrl = process.env.LLM_BASE_URL?.trim().replace(/\/+$/, "");
  if (!baseUrl) {
    return undefined;
  }

  const config: LLMConfig = {
    baseUrl,
    model: process.env.LLM_MODEL?.trim() || DEFAULT_LLM_MODEL,
    timeoutMs: parsePositiveInt(
      process.env.LLM_TIMEOUT_MS,
      DEFAULT_LLM_TIMEOUT_MS
    ),
    maxTokens: parsePositiveInt(
      process.env.LLM_MAX_TOKENS,
      DEFAULT_LLM_MAX_TOKENS
    ),
    temperature: parseNonNegativeNumber(
      process.env.LLM_TEMPERATURE,
      DEFAULT_LLM_TEMPERATURE
    ),
  };
  const apiKey = process.env.LLM_API_KEY?.trim();
  if (apiKey) {
    config.apiKey = apiKey;
  }
  return config;
}

/**
 * Parses a non-negative number environment variable, falling back when invalid.
 *
 * @param value the raw environment value.
 * @param fallback the value to use when parsing fails.
 * @returns the parsed non-negative number or the fallback.
 */
function parseNonNegativeNumber(value: string | undefined, fallback: number) {
  if (!value) {
    return fallback;
  }
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

/**
 * Parses a positive integer environment variable, falling back when invalid.
 *
 * @param value the raw environment value.
 * @param fallback the value to use when parsing fails.
 * @returns the parsed positive integer or the fallback.
 */
function parsePositiveInt(value: string | undefined, fallback: number) {
  if (!value) {
    return fallback;
  }
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}
