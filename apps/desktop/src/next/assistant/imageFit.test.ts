import { describe, expect, it } from "vitest";
import { encodeToFit, firstAttempt, MAX_SIDE, nextAttempt, type Attempt } from "./imageFit";

describe("图片缩到多大", () => {
  it.each([
    [4000, 3000, 2048, 1536],
    [3000, 4000, 1536, 2048],
    [2048, 1000, 2048, 1000],
    [800, 600, 800, 600],
    [9000, 2, 2048, 1],
  ])("%i×%i → %i×%i，小图不放大", (w, h, width, height) => {
    expect(firstAttempt(w, h)).toEqual({ width, height, quality: 0.85 });
  });

  it("先一档一档降质量，到底了才缩尺寸", () => {
    const steps: Attempt[] = [];
    for (let a: Attempt | null = firstAttempt(4000, 3000); a && steps.length < 7; a = nextAttempt(a)) steps.push(a);
    expect(steps.map((s) => [s.width, s.quality])).toEqual([
      [2048, 0.85], [2048, 0.75], [2048, 0.65], [2048, 0.55], [2048, 0.45], [1638, 0.65], [1638, 0.55],
    ]);
  });

  it("放得下就停，不多导出", async () => {
    const tried: Attempt[] = [];
    const encode = async (a: Attempt) => {
      tried.push(a);
      return { size: a.quality > 0.7 ? 900 : 700 };
    };
    expect(await encodeToFit(4000, 3000, encode, 768)).toEqual({ size: 700 });
    expect(tried.map((a) => a.quality)).toEqual([0.85, 0.75, 0.65]);
  });

  it("怎么缩都太大时放弃，不会一直试", async () => {
    let smallest = MAX_SIDE;
    const result = await encodeToFit(4000, 3000, async (a) => {
      smallest = a.width;
      return { size: 1e9 };
    });
    expect(result).toBeNull();
    expect(smallest).toBeGreaterThanOrEqual(320);
  });
});
