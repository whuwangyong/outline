import type { LLMConfig } from "./config";

/** Chat message role accepted by an OpenAI-compatible chat endpoint. */
export type ChatRole = "system" | "user" | "assistant";

/** A single message sent to the chat completion endpoint. */
export interface ChatMessage {
  /** Role of the message author. */
  role: ChatRole;
  /** Text content of the message. */
  content: string;
}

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
 * Extracts the assistant message from an OpenAI-compatible chat response.
 *
 * @param json the parsed response body.
 * @returns the assistant message content.
 * @throws if the response is malformed or empty.
 */
function extractContent(json: unknown): string {
  if (!isRecord(json)) {
    throw new Error("LLM response is not an object");
  }
  if (!Array.isArray(json.choices) || json.choices.length === 0) {
    throw new Error("LLM response is missing choices");
  }
  const [choice] = json.choices;
  if (!isRecord(choice) || !isRecord(choice.message)) {
    throw new Error("LLM response choice is missing a message");
  }
  const content = choice.message.content;
  if (typeof content !== "string") {
    throw new Error("LLM response message content is not a string");
  }
  const trimmed = content.trim();
  if (!trimmed) {
    throw new Error("LLM response content is empty");
  }
  return trimmed;
}

/**
 * Client for the configured OpenAI-compatible chat completion service.
 */
export default class LLMClient {
  private readonly config: LLMConfig;

  /**
   * Creates a generation client.
   *
   * @param config the generation service configuration.
   */
  constructor(config: LLMConfig) {
    this.config = config;
  }

  /**
   * Sends a non-streaming chat completion request and returns the answer text.
   *
   * @param messages the conversation messages to send.
   * @returns the generated assistant message.
   * @throws if the request fails or the response is malformed.
   */
  async chat(messages: ChatMessage[]): Promise<string> {
    const url = `${this.config.baseUrl}/chat/completions`;
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (this.config.apiKey) {
      headers.Authorization = `Bearer ${this.config.apiKey}`;
    }
    const body = {
      model: this.config.model,
      messages,
      max_tokens: this.config.maxTokens,
      temperature: this.config.temperature,
      stream: false,
    };

    const response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.config.timeoutMs),
    });
    if (!response.ok) {
      const text = (await response.text()).slice(0, 200);
      throw new Error(
        `LLM request failed with status ${response.status}: ${text}`
      );
    }
    const json: unknown = await response.json();
    return extractContent(json);
  }
}
