import { Node } from "prosemirror-model";
import { schema } from "@server/editor";
import {
  chunkProsemirrorDocument,
  documentSearchHash,
  hashChunks,
} from "./DocumentChunker";

describe("DocumentChunker", () => {
  it("splits chunks by heading and keeps the title in embedding text", () => {
    const doc = Node.fromJSON(schema, {
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 2 },
          content: [{ type: "text", text: "报销流程" }],
        },
        {
          type: "paragraph",
          content: [{ type: "text", text: "提交发票并等待审批。" }],
        },
        {
          type: "heading",
          attrs: { level: 2 },
          content: [{ type: "text", text: "审批时限" }],
        },
        {
          type: "paragraph",
          content: [{ type: "text", text: "通常三个工作日内完成。" }],
        },
      ],
    });

    const chunks = chunkProsemirrorDocument("财务制度", doc);

    expect(chunks).toHaveLength(2);
    expect(chunks[0].heading).toBe("报销流程");
    expect(chunks[0].content).toBe("报销流程\n提交发票并等待审批。");
    expect(chunks[0].embedText).toBe(
      "财务制度\n报销流程\n提交发票并等待审批。"
    );
    expect(chunks[1].heading).toBe("审批时限");
    expect(chunks[1].content).toBe("审批时限\n通常三个工作日内完成。");
  });

  it("formats bullet lists as newline-separated items", () => {
    const doc = Node.fromJSON(schema, {
      type: "doc",
      content: [
        {
          type: "bullet_list",
          content: [
            {
              type: "list_item",
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "text", text: "第一项" }],
                },
              ],
            },
            {
              type: "list_item",
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "text", text: "第二项" }],
                },
              ],
            },
          ],
        },
      ],
    });

    const chunks = chunkProsemirrorDocument("清单", doc);

    expect(chunks).toHaveLength(1);
    expect(chunks[0].content).toBe("- 第一项\n- 第二项");
  });

  it("formats table rows as pipe-separated text", () => {
    const cell = (type: string, text: string) => ({
      type,
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text }],
        },
      ],
    });
    const doc = Node.fromJSON(schema, {
      type: "doc",
      content: [
        {
          type: "table",
          content: [
            {
              type: "tr",
              content: [cell("th", "名称"), cell("th", "说明")],
            },
            {
              type: "tr",
              content: [cell("td", "值"), cell("td", "内容")],
            },
          ],
        },
      ],
    });

    const chunks = chunkProsemirrorDocument("表格", doc);

    expect(chunks[0].content).toBe("名称 | 说明\n值 | 内容");
  });

  it("splits long blocks with bounded size and overlap", () => {
    const text = "长".repeat(2000);
    const doc = Node.fromJSON(schema, {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text }],
        },
      ],
    });

    const chunks = chunkProsemirrorDocument("长文档", doc);

    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.content.length).toBeLessThanOrEqual(800);
      expect(chunk.embedText.startsWith("长文档\n")).toBe(true);
    }
    expect(chunks[1].content.startsWith(chunks[0].content.slice(-100))).toBe(
      true
    );
  });

  it("falls back to a title-only chunk for an empty document", () => {
    const doc = Node.fromJSON(schema, {
      type: "doc",
      content: [{ type: "paragraph" }],
    });

    const chunks = chunkProsemirrorDocument("只有标题", doc);

    expect(chunks).toEqual([{ content: "只有标题", embedText: "只有标题" }]);
  });

  it("produces a stable hash that changes with title or chunk content", () => {
    const chunks = [
      { content: "正文", heading: "小节", embedText: "标题\n小节\n正文" },
    ];

    const base = hashChunks("标题", chunks);

    expect(base).toMatch(/^[a-f0-9]{64}$/);
    expect(hashChunks("标题", chunks)).toBe(base);
    expect(hashChunks("另一个标题", chunks)).not.toBe(base);
    expect(
      hashChunks("标题", [{ ...chunks[0], content: "不同正文" }])
    ).not.toBe(base);
  });

  it("includes model and dimensions in the search document hash", () => {
    const chunks = [
      { content: "正文", heading: "小节", embedText: "标题\n小节\n正文" },
    ];

    const hash = documentSearchHash("bge-m3", 1024, "标题", chunks);

    expect(documentSearchHash("bge-m3", 1024, "标题", chunks)).toBe(hash);
    expect(documentSearchHash("bge-m3", 512, "标题", chunks)).not.toBe(hash);
    expect(documentSearchHash("other", 1024, "标题", chunks)).not.toBe(hash);
  });
});
