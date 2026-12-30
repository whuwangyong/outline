import "../../../../server/scripts/bootstrap";
import Document from "@server/models/Document";
import { getEmbeddingConfig } from "../config";
import { indexDocument } from "../HybridSearchProvider";

const PAGE_SIZE = 50;

/**
 * Indexes all existing documents into the vector store in pages.
 */
async function main() {
  const config = getEmbeddingConfig();
  if (!config) {
    console.error("EMBEDDING_BASE_URL is not set");
    process.exit(1);
  }

  let offset = 0;
  let indexed = 0;
  let skipped = 0;
  let failed = 0;

  for (;;) {
    const documents = await Document.unsafeFindAll({
      scope: null,
      attributes: ["id", "title", "content", "text", "teamId"],
      where: { deletedAt: null, template: false },
      order: [
        ["createdAt", "ASC"],
        ["id", "ASC"],
      ],
      limit: PAGE_SIZE,
      offset,
    });

    if (!documents.length) {
      break;
    }

    for (const document of documents) {
      try {
        const changed = await indexDocument(document);
        if (changed) {
          indexed += 1;
          console.log(
            `Indexed ${document.id} (${document.title}) [${indexed}]`
          );
        } else {
          skipped += 1;
        }
      } catch (err) {
        failed += 1;
        console.error(
          `Failed to index ${document.id} (${document.title}):`,
          err instanceof Error ? err.message : err
        );
      }
    }

    offset += documents.length;
  }

  console.log(
    `Backfill complete: ${indexed} indexed, ${skipped} skipped, ${failed} failed`
  );
  process.exit(0);
}

if (process.env.NODE_ENV !== "test") {
  void main();
}
