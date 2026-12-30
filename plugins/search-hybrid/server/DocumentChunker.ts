import { createHash } from "node:crypto";
import type { Node as ProseMirrorNode } from "prosemirror-model";
import type Document from "@server/models/Document";
import { DocumentHelper } from "@server/models/helpers/DocumentHelper";

/** Maximum characters stored in a single chunk. */
const MAX_CHUNK_CHARS = 800;

/** Characters of overlap carried between adjacent chunks. */
const CHUNK_OVERLAP_CHARS = 100;

/** Maximum length of the stored heading column. */
const MAX_HEADING_LENGTH = 255;

/** A chunk of a document ready to be embedded and indexed. */
export interface DocumentChunk {
  /** Text stored and displayed as the search result context. */
  content: string;
  /** Nearest preceding heading for the chunk. */
  heading?: string;
  /** Text sent to the embedding model, including the document title. */
  embedText: string;
}

/**
 * Converts a list block into newline-separated text.
 *
 * @param block the list node.
 * @returns the list text.
 */
function listToText(block: ProseMirrorNode): string {
  const items: string[] = [];
  block.forEach((item) => {
    const text = item.textContent.trim();
    if (text) {
      items.push(`- ${text}`);
    }
  });
  return items.join("\n");
}

/**
 * Converts a table block into pipe-separated rows.
 *
 * @param block the table node.
 * @returns the table text.
 */
function tableToText(block: ProseMirrorNode): string {
  const rows: string[] = [];
  block.forEach((row) => {
    const cells: string[] = [];
    row.forEach((cell) => {
      const text = cell.textContent.trim();
      if (text) {
        cells.push(text);
      }
    });
    if (cells.length) {
      rows.push(cells.join(" | "));
    }
  });
  return rows.join("\n");
}

/**
 * Extracts readable text from a top-level ProseMirror block.
 *
 * @param block the block node.
 * @returns the extracted text.
 */
function blockToText(block: ProseMirrorNode): string {
  const name = block.type.name;
  if (
    name === "bullet_list" ||
    name === "ordered_list" ||
    name === "checkbox_list"
  ) {
    return listToText(block);
  }
  if (name === "table") {
    return tableToText(block);
  }
  return block.textContent.trim();
}

/**
 * Splits a section of text into chunks bounded by the maximum chunk size.
 *
 * @param text the section text.
 * @returns chunk bodies.
 */
function packText(text: string): string[] {
  const sentences = text
    .split(/(?<=[。！？.!?\n])/u)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
  const pieces: string[] = [];
  let current = "";

  for (const sentence of sentences) {
    if (sentence.length > MAX_CHUNK_CHARS) {
      if (current) {
        pieces.push(current);
        current = "";
      }
      for (
        let start = 0;
        start < sentence.length;
        start += MAX_CHUNK_CHARS - CHUNK_OVERLAP_CHARS
      ) {
        pieces.push(sentence.slice(start, start + MAX_CHUNK_CHARS));
      }
      continue;
    }

    if (current && current.length + sentence.length + 1 > MAX_CHUNK_CHARS) {
      pieces.push(current);
      const tail = current.slice(-CHUNK_OVERLAP_CHARS);
      current =
        (tail + sentence).length <= MAX_CHUNK_CHARS
          ? tail + sentence
          : sentence;
    } else {
      current = current ? `${current}\n${sentence}` : sentence;
    }
  }

  if (current) {
    pieces.push(current);
  }
  return pieces;
}

/**
 * Splits a ProseMirror document into semantically useful chunks by heading and
 * paragraph.
 *
 * @param title the document title included in each chunk's embedding text.
 * @param node the ProseMirror document node.
 * @returns the document chunks in reading order.
 */
export function chunkProsemirrorDocument(
  title: string,
  node: ProseMirrorNode
): DocumentChunk[] {
  const sections: { heading?: string; blocks: string[] }[] = [];
  let current: { heading?: string; blocks: string[] } = { blocks: [] };

  const flushSection = () => {
    if (current.blocks.length) {
      sections.push(current);
    }
  };

  node.forEach((child) => {
    if (child.type.name === "heading") {
      flushSection();
      const heading = child.textContent.trim();
      current = {
        heading: heading || undefined,
        blocks: [],
      };
      return;
    }
    const text = blockToText(child);
    if (text) {
      current.blocks.push(text);
    }
  });
  flushSection();

  const chunks: DocumentChunk[] = [];
  for (const section of sections) {
    const heading = section.heading?.slice(0, MAX_HEADING_LENGTH);
    for (const body of packText(section.blocks.join("\n"))) {
      const content = heading ? `${heading}\n${body}` : body;
      chunks.push({
        content,
        heading,
        embedText: `${title}\n${content}`,
      });
    }
  }

  if (!chunks.length && title) {
    chunks.push({
      content: title,
      embedText: title,
    });
  }

  return chunks;
}

/**
 * Splits a document into semantically useful chunks by heading and paragraph.
 *
 * @param document the document to chunk.
 * @returns the document chunks in reading order.
 */
export function chunkDocument(document: Document): DocumentChunk[] {
  return chunkProsemirrorDocument(
    document.title,
    DocumentHelper.toProsemirror(document)
  );
}

/**
 * Computes a stable content hash for a document's chunks so unchanged
 * documents can skip re-embedding.
 *
 * @param title the document title.
 * @param chunks the document chunks.
 * @returns a hex sha256 digest.
 */
export function hashChunks(title: string, chunks: DocumentChunk[]): string {
  const hash = createHash("sha256");
  hash.update(title);
  for (const chunk of chunks) {
    hash.update("\n--CHUNK--\n");
    hash.update(chunk.heading ?? "");
    hash.update("\n");
    hash.update(chunk.content);
  }
  return hash.digest("hex");
}

/**
 * Computes the content hash used for incremental indexing. Including the model
 * name and dimensions ensures a model change invalidates every existing chunk.
 *
 * @param model the embedding model name.
 * @param dimensions the embedding dimensions.
 * @param title the document title.
 * @param chunks the document chunks.
 * @returns a hex sha256 digest.
 */
export function documentSearchHash(
  model: string,
  dimensions: number,
  title: string,
  chunks: DocumentChunk[]
): string {
  return hashChunks(`${model}:${dimensions}:${title}`, chunks);
}
