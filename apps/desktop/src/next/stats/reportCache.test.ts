import { expect, it, vi } from "vitest";
import { periodsOf } from "./periods";
import { cached, invalidate, readReport } from "./reportCache";
import { sampleStatsSource, SAMPLE_TODAY } from "./sample";
import type { StatsReport, StatsSource } from "./types";

const [left, current] = periodsOf("week", SAMPLE_TODAY);
const sourceWithSpy = () => ({ ...sampleStatsSource, report: vi.fn<StatsSource["report"]>() });

it("同步首绘旧值，刷新后同一项合并请求，其他项用到时重读", async () => {
  const source = sourceWithSpy();
  const old = await sampleStatsSource.report(current);
  const fresh = { ...old, done_count: 99 };
  source.report.mockResolvedValue(old);
  await readReport(source, current);
  await readReport(source, left);
  await readReport(source, left);
  expect(source.report).toHaveBeenCalledTimes(2);
  invalidate(source);
  source.report.mockResolvedValue(fresh);
  const reading = readReport(source, current);
  expect(cached(source, current)).toBe(old);
  expect(readReport(source, current)).toBe(reading);
  await reading;
  expect(cached(source, current)).toBe(fresh);
  expect(cached(source, left)).toBe(old);
  expect(source.report).toHaveBeenCalledTimes(3);
  expect(await readReport(source, left)).toBe(fresh);
  expect(source.report).toHaveBeenCalledTimes(4);
});

it("刷新之前发出的慢请求不能写回新缓存", async () => {
  const source = sourceWithSpy();
  let finish!: (report: StatsReport) => void;
  const slow = new Promise<StatsReport>(resolve => { finish = resolve; });
  const fresh = await sampleStatsSource.report(current);
  source.report.mockReturnValueOnce(slow).mockResolvedValue(fresh);
  const first = readReport(source, current);
  await Promise.resolve();
  invalidate(source);
  await readReport(source, current);
  finish({ ...fresh, done_count: 100 });
  await first;
  expect(cached(source, current)).toBe(fresh);
});

it("预读失败不留失败缓存，切过去重试，已有值刷新失败继续显示", async () => {
  const source = sourceWithSpy();
  const value = await sampleStatsSource.report(left);
  source.report.mockRejectedValueOnce(new Error()).mockResolvedValueOnce(value).mockRejectedValue(new Error());
  expect(await readReport(source, left)).toBeUndefined();
  expect(await readReport(source, left)).toBe(value);
  invalidate(source);
  expect(await readReport(source, left)).toBe(value);
  expect(cached(source, left)).toBe(value);
  expect(source.report).toHaveBeenCalledTimes(3);
});

it("缓存按数据源、范围和起止日隔离", async () => {
  const source = sourceWithSpy();
  source.report.mockResolvedValue(await sampleStatsSource.report(current));
  await readReport(source, current);
  expect(cached(sourceWithSpy(), current)).toBeUndefined();
  expect(cached(source, { ...current, scope: "month" })).toBeUndefined();
  expect(cached(source, { ...current, from: left.from })).toBeUndefined();
  expect(cached(source, { ...current, to: left.to })).toBeUndefined();
});
