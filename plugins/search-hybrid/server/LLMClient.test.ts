import type { LLMConfig } from "./config";
import { getLLMConfig } from "./config";
import LLMClient from "./LLMClient";

const LLM_ENV_KEYS = [
  "LLM_BASE_URL",
  "LLM_API_KEY",
  "LLM_MODEL",
  "LLM_TIMEOUT_MS",
  "LLM_MAX_TOKENS",
  "LLM_TEMPERATURE",
] as const;

const baseConfig: LLMConfig = {
  baseUrl: "http://llm.internal:8000/v1",
  apiKey: "secret-key",
  model: "deepseek-v4-flash",
  timeoutMs: 60000,
  maxTokens: 1000,
  temperature: 0.2,
};

/**
 * Builds an OpenAI-compatible chat completion response.
 *
 * @param content the assistant message content.
 * @returns the HTTP response.
 */
function completionResponse(content: string) {
  return new Response(
    JSON.stringify({ choices: [{ message: { role: "assistant", content } }] }),
    {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }
  );
}

describe("getLLMConfig", () => {
  const saved = new Map<string, string | undefined>();

  beforeEach(() => {
    for (const key of LLM_ENV_KEYS) {
      saved.set(key, process.env[key]);
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const key of LLM_ENV_KEYS) {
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
    expect(getLLMConfig()).toBeUndefined();

    process.env.LLM_BASE_URL = "   ";
    expect(getLLMConfig()).toBeUndefined();
  });

  it("defaults to deepseek-v4-flash and generation limits", () => {
    process.env.LLM_BASE_URL = "http://llm.internal:8000/v1/";

    const config = getLLMConfig();

    expect(config).toEqual({
      baseUrl: "http://llm.internal:8000/v1",
      model: "deepseek-v4-flash",
      timeoutMs: 60000,
      maxTokens: 1000,
      temperature: 0.2,
    });
    expect(config && "apiKey" in config).toBe(false);
  });

  it("reads explicit overrides and falls back on invalid numbers", () => {
    process.env.LLM_BASE_URL = "http://generate/v1";
    process.env.LLM_API_KEY = " key ";
    process.env.LLM_MODEL = "qwen-3.8-27b";
    process.env.LLM_TIMEOUT_MS = "30000";
    process.env.LLM_MAX_TOKENS = "512";
    process.env.LLM_TEMPERATURE = "0";

    expect(getLLMConfig()).toEqual({
      baseUrl: "http://generate/v1",
      apiKey: "key",
      model: "qwen-3.8-27b",
      timeoutMs: 30000,
      maxTokens: 512,
      temperature: 0,
    });

    process.env.LLM_TIMEOUT_MS = "0";
    process.env.LLM_MAX_TOKENS = "-5";
    process.env.LLM_TEMPERATURE = "-1";

    expect(getLLMConfig()).toMatchObject({
      timeoutMs: 60000,
      maxTokens: 1000,
      temperature: 0.2,
    });
  });
});

describe("LLMClient", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("posts a chat completion request and returns the answer", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(completionResponse("  这是回答 [1]  "));
    vi.stubGlobal("fetch", fetchMock);

    const client = new LLMClient(baseConfig);
    const answer = await client.chat([
      { role: "system", content: "system" },
      { role: "user", content: "问题" },
    ]);

    expect(fetchMock).toHaveBeenCalledWith(
      "http://llm.internal:8000/v1/chat/completions",
      expect.objectContaining({
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer secret-key",
        },
        body: JSON.stringify({
          model: "deepseek-v4-flash",
          messages: [
            { role: "system", content: "system" },
            { role: "user", content: "问题" },
          ],
          max_tokens: 1000,
          temperature: 0.2,
          stream: false,
        }),
      })
    );
    expect(answer).toBe("这是回答 [1]");
  });

  it("omits authorization when no API key is configured", async () => {
    const fetchMock = vi.fn().mockResolvedValue(completionResponse("ok"));
    vi.stubGlobal("fetch", fetchMock);

    const client = new LLMClient({ ...baseConfig, apiKey: undefined });
    await client.chat([{ role: "user", content: "hi" }]);

    expect(fetchMock).toHaveBeenCalledWith(
      "http://llm.internal:8000/v1/chat/completions",
      expect.objectContaining({
        headers: { "Content-Type": "application/json" },
      })
    );
  });

  it("throws on non-success status", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("overloaded", { status: 503 }))
    );

    const client = new LLMClient(baseConfig);
    await expect(
      client.chat([{ role: "user", content: "hi" }])
    ).rejects.toThrow("LLM request failed with status 503");
  });

  it("throws on malformed or empty responses", async () => {
    const client = new LLMClient(baseConfig);

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ choices: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      )
    );
    await expect(
      client.chat([{ role: "user", content: "hi" }])
    ).rejects.toThrow("LLM response is missing choices");

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(completionResponse("   "))
    );
    await expect(
      client.chat([{ role: "user", content: "hi" }])
    ).rejects.toThrow("LLM response content is empty");
  });
});
