import { useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";
import { adjacent } from "./navigation";
import { cached, invalidate, readReport } from "./reportCache";
import type { StatsPeriod, StatsSource } from "./types";

type Page = { source: StatsSource; periods: StatsPeriod[]; index: number; failed: boolean };

export function useReports(source: StatsSource, periods: StatsPeriod[], index: number,
  refreshKey: number, attempt: number, swiped?: StatsPeriod) {
  const period = periods[index];
  const previous = useRef<Page>();
  const [failed, setFailed] = useState<StatsPeriod>();
  const [, redraw] = useReducer(n => n + 1, 0);

  useLayoutEffect(() => invalidate(source), [source, refreshKey, attempt]);
  useEffect(() => {
    let live = true;
    async function load() {
      // 严格模式的第一次挂载会立即清理，不发两轮请求。
      await Promise.resolve();
      if (!live) return;
      const value = await readReport(source, period);
      if (!live) return;
      setFailed(value ? undefined : period);
      redraw();
      if (!value) return;
      for (const step of [-1, 1] as const) {
        const neighbor = adjacent(periods, index, step);
        if (!neighbor) continue;
        const old = cached(source, neighbor);
        const next = await readReport(source, neighbor);
        if (!live) return;
        if (next && next !== old) redraw();
      }
    }
    void load();
    return () => { live = false; };
  }, [source, periods, index, period, refreshKey, attempt]);

  const value = cached(source, period);
  const old = previous.current;
  // 点击时保留旧内容；手势松开则必须同步换页，让弹簧接续手指的位置。
  const waiting = !value && failed !== period && swiped !== period &&
    old?.source === source && old.periods[old.index] !== period;
  const shown = waiting ? old : { source, periods, index, failed: !value && failed === period };
  useLayoutEffect(() => { previous.current = shown; });
  return { shown, waiting, value };
}
