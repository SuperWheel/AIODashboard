import type { StatsPeriod, StatsReport, StatsSource } from "./types";

type Entry = { value?: StatsReport; fresh?: boolean; pending?: Promise<StatsReport | undefined> };

const caches = new WeakMap<StatsSource, Map<string, Entry>>();

function reportKey({ scope, from, to }: StatsPeriod) {
  return [scope, from, to].join(":");
}

export function cached(source: StatsSource, period: StatsPeriod) {
  return caches.get(source)?.get(reportKey(period))?.value;
}

export function invalidate(source: StatsSource) {
  // 替换条目让刷新前的在途响应失去写入资格，仍可用旧值首绘。
  const cache = caches.get(source);
  cache?.forEach(({ value }, key) => cache.set(key, { value }));
}

export function readReport(source: StatsSource, period: StatsPeriod): Promise<StatsReport | undefined> {
  let cache = caches.get(source);
  if (!cache) {
    cache = new Map();
    caches.set(source, cache);
  }
  const key = reportKey(period);
  const entry = cache.get(key) ?? {};
  if (entry.fresh) return Promise.resolve(entry.value);
  if (entry.pending) return entry.pending;
  cache.set(key, entry);
  entry.pending = Promise.resolve().then(() => source.report(period)).then(
    value => {
      if (cache.get(key) !== entry) return undefined;
      entry.value = value;
      entry.fresh = true;
      entry.pending = undefined;
      return value;
    },
    () => {
      entry.pending = undefined;
      return cache.get(key) === entry ? entry.value : undefined;
    },
  );
  return entry.pending;
}
