import type { LLMConfig } from "./config";
import {
  buildCitations,
  buildPromptMessages,
  generateAnswer,
} from "./RagService";
import type { CitationSource, PromptChunk } from "./RagService";

const config: LLMConfig = {
  baseUrl: "http://llm.internal:8000/v1",
  model: "deepseek-v4-flash",
  timeoutMs: 60000,
  maxTokens: 1000,
  temperature: 0.2,
};

describe("buildPromptMessages", () => {
  it("numbers chunks and includes title, heading and question", () => {
    const chunks: PromptChunk[] = [
      {
        document: { title: "报销制度" },
        heading: "差旅报销",
        content: "差旅费用需在出差后 7 个工作日内提交。",
      },
      {
        document: { title: "入职指南" },
        content: "新员工第一周需要完成安全培训。",
      },
    ];

    const messages = buildPromptMessages("差旅怎么报销？", chunks);

    expect(messages).toHaveLength(2);
    expect(messages[0].role).toBe("system");
    expect(messages[0].content).toContain("[1]");
    expect(messages[1].role).toBe("user");
    expect(messages[1].content).toContain(
      "[1] 报销制度 - 差旅报销\n差旅费用需在出差后 7 个工作日内提交。"
    );
    expect(messages[1].content).toContain(
      "[2] 入职指南\n新员工第一周需要完成安全培训。"
    );
    expect(messages[1].content).toContain("Question: 差旅怎么报销？");
  });

  it("truncates long chunk content", () => {
    const messages = buildPromptMessages("question", [
      {
        document: { title: "Long" },
        content: "x".repeat(1500),
      },
    ]);

    expect(messages[1].content).toContain("x".repeat(1200));
    expect(messages[1].content).not.toContain("x".repeat(1201));
  });
});

describe("buildCitations", () => {
  it("groups citation indices by document and preserves order", () => {
    const chunks: CitationSource[] = [
      {
        document: {
          id: "doc-1",
          title: "报销制度",
          path: "/doc/reimburse-1",
        },
        content: "  差旅费用需在出差后  7 个工作日内提交。 ",
      },
      {
        document: {
          id: "doc-2",
          title: "入职指南",
          path: "/doc/onboarding-2",
        },
        content: "新员工第一周需要完成安全培训。",
      },
      {
        document: {
          id: "doc-1",
          title: "报销制度",
          path: "/doc/reimburse-1",
        },
        content: "住宿标准按城市级别执行。",
      },
    ];

    const citations = buildCitations(chunks);

    expect(citations).toEqual([
      {
        documentId: "doc-1",
        title: "报销制度",
        url: "/doc/reimburse-1",
        indices: [1, 3],
        excerpt: "差旅费用需在出差后 7 个工作日内提交。",
      },
      {
        documentId: "doc-2",
        title: "入职指南",
        url: "/doc/onboarding-2",
        indices: [2],
        excerpt: "新员工第一周需要完成安全培训。",
      },
    ]);
  });

  it("truncates long excerpts and omits empty excerpts", () => {
    const citations = buildCitations([
      {
        document: { id: "a", title: "A", path: "/doc/a" },
        content: "y".repeat(300),
      },
      {
        document: { id: "b", title: "B", path: "/doc/b" },
        content: "   ",
      },
    ]);

    expect(citations[0].excerpt).toBe(`${"y".repeat(160)}…`);
    expect(citations[1].excerpt).toBeUndefined();
  });
});

describe("generateAnswer", () => {
  it("sends the built prompt to the chat client", async () => {
    const calls: unknown[] = [];
    const answer = await generateAnswer(
      config,
      "问题",
      [{ document: { title: "文档" }, content: "内容" }],
      {
        chat: async (messages) => {
          calls.push(messages);
          return "回答 [1]";
        },
      }
    );

    expect(answer).toBe("回答 [1]");
    expect(calls).toEqual([
      buildPromptMessages("问题", [
        { document: { title: "文档" }, content: "内容" },
      ]),
    ]);
  });
});
