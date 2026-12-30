import { RRF_K, buildChunkSnippet, fuseRankings, rrfScore } from "./Ranking";

describe("Ranking", () => {
  it("fuses full-text and vector candidates with Reciprocal Rank Fusion", () => {
    const fullText = [
      { document: { id: "a" }, context: "全文A" },
      { document: { id: "b" }, context: "全文B" },
    ];
    const vector = [
      { document: { id: "b" }, rank: 1, hit: { content: "向量B" } },
      { document: { id: "c" }, rank: 2, hit: { content: "向量C" } },
    ];

    const fused = fuseRankings(fullText, vector);

    expect(fused.map((result) => result.document.id)).toEqual(["b", "a", "c"]);
    expect(fused[0].ranking).toBeCloseTo(1 / (RRF_K + 2) + 1 / (RRF_K + 1));
    expect(fused[1].ranking).toBeCloseTo(1 / (RRF_K + 1));
    expect(fused[2].ranking).toBeCloseTo(1 / (RRF_K + 2));
    expect(fused[0].context).toBe("全文B");
    expect(fused[1].context).toBe("全文A");
    expect(fused[2].context).toBe("向量C");
  });

  it("deduplicates documents returned by both retrievers", () => {
    const fused = fuseRankings(
      [{ document: { id: "a" }, context: "全文" }],
      [{ document: { id: "a" }, rank: 1, hit: { content: "向量" } }]
    );

    expect(fused).toHaveLength(1);
    expect(fused[0].document.id).toBe("a");
    expect(fused[0].context).toBe("全文");
  });

  it("uses a truncated chunk snippet when only vector context exists", () => {
    const content = `  hello   world ${"x".repeat(300)}`;
    const fused = fuseRankings(
      [],
      [{ document: { id: "a" }, rank: 1, hit: { content } }]
    );

    expect(fused[0].context?.startsWith("hello world xxx")).toBe(true);
    expect(fused[0].context?.endsWith("…")).toBe(true);
    expect(fused[0].context?.length).toBe(251);
    expect(fused[0].ranking).toBeCloseTo(1 / (RRF_K + 1));
  });

  it("returns undefined for empty chunk content", () => {
    expect(buildChunkSnippet({ content: "   \n " })).toBeUndefined();
    expect(buildChunkSnippet(undefined)).toBeUndefined();
  });

  it("scores ranks from one or both retrievers", () => {
    expect(rrfScore(undefined, undefined)).toBe(0);
    expect(rrfScore(1, undefined)).toBe(1 / (RRF_K + 1));
    expect(rrfScore(undefined, 1)).toBe(1 / (RRF_K + 1));
    expect(rrfScore(1, 1)).toBe(2 / (RRF_K + 1));
  });
});
