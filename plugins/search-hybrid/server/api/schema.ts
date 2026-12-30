import { z } from "zod";
import { DocumentValidation } from "@shared/validations";
import { BaseSchema } from "@server/routes/api/schema";

export const DocumentsAskSchema = BaseSchema.extend({
  body: z.object({
    /** Question to answer from the knowledge base */
    query: z
      .string()
      .trim()
      .min(1)
      .max(DocumentValidation.maxSearchQueryLength),
  }),
});

export type DocumentsAskReq = z.infer<typeof DocumentsAskSchema>;
