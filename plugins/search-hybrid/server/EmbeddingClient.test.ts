import EmbeddingClient, {
  formatVector,
  normalizeVector,
} from "./EmbeddingClient";
import type { EmbeddingConfig } from "./config";

const baseConfig: EmbeddingConfig = {
  baseUrl: "http://bge-m3.internal:8000/v1",
  model: "bge-m3",
  dimensions: 1024,
  batchSize: 2,
  timeoutMs: 5000,
};

/**
 * Builds a one-hot vector for asserting order and normalization.
 *
 * @param position the index of the single non-zero element.
 * @param dimensions vector length.
 * @returns the one-hot vector.
 */
function oneHot(position: number, dimensions = 1024) {
  return Array.from({ length: dimensions }, (_, index) =>
    index === position ? 1 : 0
  );
}

/**
 * Builds an OpenAI-compatible embedding response.
 *
 * @param vectors the embeddings to include.
 * @returns the HTTP response.
 */
function embeddingResponse(vectors: number[][]) {
  return new Response(
    JSON.stringify({
      data: vectors.map((embedding) => ({ embedding })),
    }),
    {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }
  );
}

describe("EmbeddingClient", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("calls the OpenAI-compatible embeddings endpoint with auth", async () => {
    const fetchMock = vi.fn().mockResolvedValue(embeddingResponse([oneHot(3)]));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("EMBEDDING_API_KEY", "secret-key");

    const client = new EmbeddingClient(baseConfig);
    const vector = await client.embedQuery("报销流程");

    expect(fetchMock).toHaveBeenCalledWith(
      "http://bge-m3.internal:8000/v1/embeddings",
      expect.objectContaining({
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer secret-key",
        },
        body: JSON.stringify({ model: "bge-m3", input: ["报销流程"] }),
      })
    );
    expect(vector).toHaveLength(1024);
    expect(vector[3]).toBeCloseTo(1);
    expect(vector.reduce((sum, value) => sum + value * value, 0)).toBeCloseTo(
      1
    );
  });

  it("splits document chunks into ordered batches", async () => {
    const requestedBatches: string[][] = [];
    let position = 0;
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const rawBody = typeof init?.body === "string" ? init.body : "";
      const body = JSON.parse(rawBody);
      const inputs: string[] = body.input;
      requestedBatches.push(inputs);
      return embeddingResponse(inputs.map(() => oneHot(position++)));
    });
    vi.stubGlobal("fetch", fetchMock);

    const client = new EmbeddingClient({ ...baseConfig, batchSize: 2 });
    const vectors = await client.embedDocuments(["a", "b", "c"]);

    expect(requestedBatches).toEqual([["a", "b"], ["c"]]);
    expect(vectors).toHaveLength(3);
    expect(
      vectors.map((vector) => vector.findIndex((value) => value === 1))
    ).toEqual([0, 1, 2]);
  });

  it("retries once after a server error", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response("upstream unavailable", { status: 503 })
      )
      .mockResolvedValueOnce(embeddingResponse([oneHot(0)]));
    vi.stubGlobal("fetch", fetchMock);

    const client = new EmbeddingClient({ ...baseConfig, timeoutMs: 1000 });
    const vector = await client.embedQuery("query");

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(vector[0]).toBeCloseTo(1);
  });

  it("throws after both attempts fail", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(new Response("upstream unavailable", { status: 503 }))
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = new EmbeddingClient({ ...baseConfig, timeoutMs: 1000 });
    await expect(client.embedQuery("query")).rejects.toThrow("status 503");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("rejects malformed or too-short embedding responses", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(new Response(JSON.stringify({}), { status: 200 }))
      )
    );
    const client = new EmbeddingClient({ ...baseConfig, timeoutMs: 1000 });
    await expect(client.embedQuery("query")).rejects.toThrow("missing data");

    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          embeddingResponse([Array.from({ length: 512 }, () => 0.1)])
        )
      )
    );
    await expect(client.embedQuery("query")).rejects.toThrow(
      "expected at least 1024"
    );
  });
});

describe("normalizeVector", () => {
  it("truncates to the configured dimensions and normalizes", () => {
    const vector = normalizeVector([3, 4, 5], 2);

    expect(vector).toHaveLength(2);
    expect(vector[0]).toBeCloseTo(0.6);
    expect(vector[1]).toBeCloseTo(0.8);
  });

  it("throws when the vector is shorter than configured dimensions", () => {
    expect(() => normalizeVector([1, 2], 3)).toThrow("expected at least 3");
  });

  it("formats vectors as a pgvector literal", () => {
    expect(formatVector([0.5, -1])).toBe("[0.5,-1]");
  });
});
