import { afterEach, expect, it, vi } from "vitest";
import { layoutWords, prepareWords } from "./cloud";
import { reportQueue } from "./useReports";

afterEach(() => vi.unstubAllGlobals());

it("冷排可分片让路，挂载和重访复用结果，替换数据后重新排", () => {
  const words = [{ text: "晨跑", count: 5 }, { text: "读书", count: 3 }];
  const prepare = prepareWords(words);
  expect(prepare(0)).toBe(false);
  expect(prepare()).toBe(true);
  expect(prepareWords(words)(0)).toBe(true);
  const result = layoutWords(words);
  expect(layoutWords(words)).toBe(result);
  const fresh = [...words];
  expect(prepareWords(fresh)(0)).toBe(false);
  expect(layoutWords(fresh)).toEqual(result);
});

it("拖动到落稳前不发布迟到的报告；恢复后先补当前页、再逐页挂载，切范围清掉旧工作", () => {
  let tick!: () => void;
  vi.stubGlobal("requestIdleCallback", (run: () => void) => { tick = run; return 1; });
  vi.stubGlobal("cancelIdleCallback", vi.fn());
  const queue = reportQueue();
  const published: string[] = [];
  queue.add(() => published.push("远页"), 2);
  queue.pause();
  queue.add(() => published.push("邻页"), 1);
  tick();
  queue.add(() => published.push("当前"), 0);
  expect(published).toEqual([]);
  queue.resume();
  tick();
  expect(published).toEqual(["当前"]);
  tick();
  expect(published).toEqual(["当前", "邻页"]);
  queue.clear();
  expect(cancelIdleCallback).toHaveBeenCalledOnce();
  expect(published).not.toContain("远页");
});
