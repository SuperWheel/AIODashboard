import { startTransition, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { prepareWords } from "./cloud";
import { cached, invalidate, readReport } from "./reportCache";
import type { StatsPeriod, StatsReport, StatsSource } from "./types";

type Page = {
  source: StatsSource;
  periods: StatsPeriod[];
  index: number;
  failed: boolean;
  reports: Map<StatsPeriod, StatsReport>;
};

// 每次空闲只挂一页。拖动和弹簧期间允许读完写缓存，暂停向视图发布。
export function reportQueue() {
  let paused = false;
  let cancel: (() => void) | undefined;
  const jobs: { run: () => void; distance: number }[] = [];
  function schedule() {
    if (paused || cancel || !jobs.length) return;
    function run() {
      cancel = undefined;
      if (paused) return;
      jobs.shift()?.run();
      schedule();
    }
    if (typeof requestIdleCallback === "function") {
      const id = requestIdleCallback(run, { timeout: 300 });
      cancel = () => cancelIdleCallback(id);
    } else {
      const id = window.setTimeout(run, 8);
      cancel = () => window.clearTimeout(id);
    }
  }
  return {
    pause() { paused = true; },
    get paused() { return paused; },
    resume() { paused = false; schedule(); },
    add(run: () => void, distance: number) {
      jobs.push({ run, distance });
      jobs.sort((a, b) => a.distance - b.distance);
      schedule();
    },
    clear() {
      cancel?.();
      cancel = undefined;
      jobs.length = 0;
    },
  };
}

export function useReports(source: StatsSource, periods: StatsPeriod[], index: number,
  refreshKey: number, attempt: number, swiped?: StatsPeriod) {
  const period = periods[index];
  const previous = useRef<Page>();
  const [failed, setFailed] = useState<StatsPeriod>();
  const [, redraw] = useReducer(n => n + 1, 0);
  // 只在进入范围时同步取首屏；换页不能顺带把刚到的缓存挂进过渡。
  const { reports, queue } = useMemo(() => {
    const reports = new Map<StatsPeriod, StatsReport>();
    const initial = cached(source, period);
    if (initial) reports.set(period, initial);
    return { reports, queue: reportQueue() };
  }, [source, periods]);

  useLayoutEffect(() => invalidate(source), [source, refreshKey, attempt]);
  useEffect(() => {
    let live = true;
    async function load(item: StatsPeriod, distance: number) {
      const result = await readReport(source, item);
      if (!live || (!result && item !== period) || (result && result === reports.get(item))) return;
      const prepare = result?.words.length ? prepareWords(result.words) : undefined;
      function publish() {
        // 正在看的这一页一次排完，马上显示；其余的切碎了在空闲时排。
        if (prepare && !prepare(distance ? 4 : Infinity)) {
          queue.add(publish, distance);
          return;
        }
        if (result) reports.set(item, result);
        if (item === period) {
          setFailed(result ? undefined : period);
          redraw();
        } else {
          // 邻页可以分段渲染，手指这时按下来不用等它挂完。
          startTransition(redraw);
        }
      }
      if (!distance && !queue.paused) publish();
      else queue.add(publish, distance);
    }
    // 严格模式的第一次挂载会立即清理，不发两轮请求。
    void Promise.resolve().then(() => {
      if (!live) return;
      void load(period, 0);
      for (const step of [-1, 1]) {
        const neighbor = periods[index + step];
        if (neighbor) void load(neighbor, 1);
      }
      // 一组最多六项，较远的页按距离分批准备，供连续翻页。
      for (let distance = 2; distance < periods.length; distance++) {
        for (const item of [periods[index - distance], periods[index + distance]]) {
          if (item) queue.add(() => { void load(item, distance); }, distance);
        }
      }
    });
    return () => { live = false; queue.clear(); };
  }, [source, periods, index, period, refreshKey, attempt, reports, queue]);

  const value = reports.get(period);
  const old = previous.current;
  // 点击时保留旧内容；手势松开则必须同步换页，让弹簧接续手指的位置。
  const waiting = !value && failed !== period && swiped !== period &&
    old?.source === source && old.periods[old.index] !== period;
  const shown = waiting ? old : { source, periods, index, reports, failed: !value && failed === period };
  useLayoutEffect(() => { previous.current = shown; });
  return { shown, waiting, value, queue };
}
