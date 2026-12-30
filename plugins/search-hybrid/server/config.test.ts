import { EMBEDDING_DIMENSIONS, getEmbeddingConfig } from "./config";

const ENV_KEYS = [
  "EMBEDDING_BASE_URL",
  "EMBEDDING_API_KEY",
  "EMBEDDING_MODEL",
  "EMBEDDING_BATCH_SIZE",
  "EMBEDDING_TIMEOUT_MS",
] as const;

describe("getEmbeddingConfig", () => {
  const saved = new Map<string, string | undefined>();

  beforeEach(() => {
    for (const key of ENV_KEYS) {
      saved.set(key, process.env[key]);
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      const value = saved.get(key);
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
    saved.clear();
  });

  it("returns undefined when no base URL is configured", () => {
    expect(getEmbeddingConfig()).toBeUndefined();

    process.env.EMBEDDING_BASE_URL = "   ";
    expect(getEmbeddingConfig()).toBeUndefined();
  });

  it("defaults to bge-m3 with 1024 dimensions", () => {
    process.env.EMBEDDING_BASE_URL = "http://bge-m3.internal:8000/v1/";

    const config = getEmbeddingConfig();

    expect(EMBEDDING_DIMENSIONS).toBe(1024);
    expect(config).toEqual({
      baseUrl: "http://bge-m3.internal:8000/v1",
      model: "bge-m3",
      dimensions: 1024,
      batchSize: 16,
      timeoutMs: 5000,
    });
    expect(config && "queryPrefix" in config).toBe(false);
  });

  it("reads explicit overrides and falls back on invalid numbers", () => {
    process.env.EMBEDDING_BASE_URL = "http://embed/v1";
    process.env.EMBEDDING_MODEL = "custom-model";
    process.env.EMBEDDING_BATCH_SIZE = "32";
    process.env.EMBEDDING_TIMEOUT_MS = "8000";

    expect(getEmbeddingConfig()).toMatchObject({
      baseUrl: "http://embed/v1",
      model: "custom-model",
      batchSize: 32,
      timeoutMs: 8000,
    });

    process.env.EMBEDDING_BATCH_SIZE = "0";
    process.env.EMBEDDING_TIMEOUT_MS = "-1";

    expect(getEmbeddingConfig()).toMatchObject({
      batchSize: 16,
      timeoutMs: 5000,
    });
  });
});
