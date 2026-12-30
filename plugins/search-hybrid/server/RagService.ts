import type User from "@server/models/User";
import type { SearchOptions } from "@server/utils/BaseSearchProvider";
import type { LLMConfig } from "./config";
import { getLLMConfig } from "./config";
import LLMClient from "./LLMClient";
import type { ChatMessage } from "./LLMClient";
import { retrieveChunksForUser } from "./Retrieval";

/** Maximum characters of a chunk included in the generation prompt. */
const MAX_CHUNK_CONTEXT_CHARS = 1200;

/** Maximum characters of a chunk shown as a citation excerpt. */
const EXCERPT_LENGTH = 160;

const SYSTEM_PROMPT = [
  "You are a helpful knowledge base assistant.",
  "Answer the user's question using only the provided context.",
  "Cite supporting context with inline markers in square brackets such as [1] or [2].",
  "If the context does not contain the answer, say that you could not find it in the knowledge base.",
  "Answer in the same language as the user's question.",
].join(" ");

/** Minimal chunk shape needed to build a prompt. */
export interface PromptChunk {
  /** Document the chunk belongs to. */
  document: { title: string };
  /** Text content of the chunk. */
  content: string;
  /** Nearest heading of the chunk. */
  heading?: string;
}

/** Minimal chunk shape needed to build a citation. */
export interface CitationSource {
  /** Document the chunk belongs to. */
  document: { id: string; title: string; path: string };
  /** Text content of the chunk. */
  content: string;
}

/** A document cited by a generated answer. */
export interface Citation {
  /** ID of the cited document. */
  documentId: string;
  /** Title of the cited document. */
  title: string;
  /** Frontend path of the cited document. */
  url: string;
  /** One-based context indices that belong to this document. */
  indices: number[];
  /** Short excerpt from the first matching chunk. */
  excerpt?: string;
}

/** Result of answering a question from the knowledge base. */
export interface RagAnswer {
  /** Generated answer text. */
  answer: string;
  /** Documents that provided context for the answer. */
  citations: Citation[];
}

/**
 * Builds the system and user messages sent to the generation model.
 *
 * @param query the user's question.
 * @param chunks the retrieved context chunks in citation order.
 * @returns the chat messages for the generation request.
 */
export function buildPromptMessages(
  query: string,
  chunks: PromptChunk[]
): ChatMessage[] {
  const context = chunks
    .map((chunk, index) => {
      const title = chunk.document.title || "Untitled";
      const heading = chunk.heading ? ` - ${chunk.heading}` : "";
      const content = chunk.content.trim().slice(0, MAX_CHUNK_CONTEXT_CHARS);
      return `[${index + 1}] ${title}${heading}\n${content}`;
    })
    .join("\n\n");

  return [
    { role: "system", content: SYSTEM_PROMPT },
    {
      role: "user",
      content: `Context:\n\n${context}\n\nQuestion: ${query}`,
    },
  ];
}

/**
 * Groups retrieved chunks by document into citation entries.
 *
 * @param chunks the retrieved chunks in citation order.
 * @returns citations deduplicated by document, in first appearance order.
 */
export function buildCitations(chunks: CitationSource[]): Citation[] {
  const byDocument = new Map<string, Citation>();
  chunks.forEach((chunk, index) => {
    const documentId = chunk.document.id;
    const existing = byDocument.get(documentId);
    if (existing) {
      existing.indices.push(index + 1);
      return;
    }
    const text = chunk.content.replace(/\s+/g, " ").trim();
    const citation: Citation = {
      documentId,
      title: chunk.document.title || "Untitled",
      url: chunk.document.path,
      indices: [index + 1],
    };
    if (text) {
      citation.excerpt =
        text.length > EXCERPT_LENGTH
          ? `${text.slice(0, EXCERPT_LENGTH)}…`
          : text;
    }
    byDocument.set(documentId, citation);
  });
  return Array.from(byDocument.values());
}

/**
 * Sends the question and retrieved chunks to the generation model.
 *
 * @param config the generation service configuration.
 * @param query the user's question.
 * @param chunks the retrieved context chunks.
 * @param client the chat client to use.
 * @returns the generated answer text.
 */
export async function generateAnswer(
  config: LLMConfig,
  query: string,
  chunks: PromptChunk[],
  client: {
    chat: (messages: ChatMessage[]) => Promise<string>;
  } = new LLMClient(config)
): Promise<string> {
  return client.chat(buildPromptMessages(query, chunks));
}

/**
 * Answers a question from the user's accessible documents using hybrid
 * retrieval and the configured generation model.
 *
 * @param user the user asking the question.
 * @param query the user's question.
 * @param options search options used for retrieval scoping.
 * @returns the generated answer and cited documents.
 */
export async function answerQuestion(
  user: User,
  query: string,
  options: SearchOptions = {}
): Promise<RagAnswer> {
  const config = getLLMConfig();
  if (!config) {
    throw new Error("LLM_BASE_URL is not configured");
  }

  const chunks = await retrieveChunksForUser(user, query, options);
  if (!chunks.length) {
    return { answer: "", citations: [] };
  }

  const answer = await generateAnswer(config, query, chunks);
  return { answer, citations: buildCitations(chunks) };
}
