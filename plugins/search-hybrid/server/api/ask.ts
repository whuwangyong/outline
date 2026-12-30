import Router from "@koa/router";
import { toError } from "@shared/utils/error";
import { InternalError, InvalidRequestError } from "@server/errors";
import Logger from "@server/logging/Logger";
import auth from "@server/middlewares/authentication";
import { rateLimiter } from "@server/middlewares/rateLimiter";
import validate from "@server/middlewares/validate";
import type { Context } from "@server/types";
import { RateLimiterStrategy } from "@server/utils/RateLimiter";
import { getLLMConfig } from "../config";
import { answerQuestion } from "../RagService";
import * as T from "./schema";

const router = new Router();

router.post(
  "documents.ask",
  auth(),
  rateLimiter(RateLimiterStrategy.TwentyFivePerMinute),
  validate(T.DocumentsAskSchema),
  async (ctx: Context<T.DocumentsAskReq>) => {
    const { query } = ctx.input.body;
    const { user } = ctx.auth;

    if (!getLLMConfig()) {
      throw InvalidRequestError("AI question answering is not configured");
    }

    try {
      const result = await answerQuestion(user, query);
      ctx.body = { data: result };
    } catch (err) {
      Logger.error("search-hybrid: Failed to generate an answer", toError(err));
      throw InternalError("Failed to generate an answer");
    }
  }
);

export default router;
