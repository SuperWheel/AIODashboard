import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { applyDone } from "../model/tasks";
import { showNotice } from "../shell/Notice";
import { addMonths, monthGrid } from "./dates";
import type { CalendarDay, CalendarSource, DayPlan, UpcomingItem } from "./types";

interface Loaded<T> {
  key: string;
  version: number;
  data: T | undefined;
  failed: boolean;
}

/** 按 key 读一份数据。同一个 key 重读时先留着旧数据，换了 key 就当还没读到。 */
function useLoaded<T>(
  key: string | null,
  load: (key: string) => Promise<T>,
  version: number,
  refreshKey: number,
) {
  const [state, setState] = useState<Loaded<T> | null>(null);
  useEffect(() => {
    if (key === null) return;
    let live = true;
    load(key).then(
      (data) => live && setState({ key, version, data, failed: false }),
      () => live && setState((old) => ({
        key, version, data: old?.key === key ? old.data : undefined, failed: true,
      })),
    );
    return () => {
      live = false;
    };
  }, [key, load, version, refreshKey]);
  return state && state.key === key ? state : null;
}

/** 勾选先改界面。until 是写入完成后那次重读的版本，读到它就以读到的为准。 */
interface Override {
  done: boolean;
  until: number;
}
type Overrides = ReadonlyMap<string, Override>;

function overridden(plan: DayPlan, version: number, overrides: Overrides): DayPlan {
  let tasks = plan.tasks;
  for (const [id, { done, until }] of overrides) {
    if (version < until) tasks = applyDone(tasks, id, done);
  }
  return tasks === plan.tasks ? plan : { ...plan, tasks };
}

export interface PlanState {
  plan: DayPlan | null;
  failed: boolean;
}

export function useCalendar(
  source: CalendarSource,
  month: string,
  selected: string,
  /** 整月展开时弹出小卡片的那天 */
  opened: string | null,
  /** 「接下来」的起止，null = 现在不显示 */
  upcomingRange: string | null,
  refreshKey: number,
) {
  const [version, setVersion] = useState(0);
  const counter = useRef(0);
  const reload = useCallback(() => {
    counter.current += 1;
    setVersion(counter.current);
    return counter.current;
  }, []);
  const [overrides, setOverrides] = useState<Overrides>(new Map());

  // 连着前后两个月一起读，左右滑的时候邻页不是空的
  const [days, setDays] = useState<ReadonlyMap<string, CalendarDay>>(new Map());
  useEffect(() => {
    let live = true;
    const from = monthGrid(addMonths(month, -1))[0];
    const to = monthGrid(addMonths(month, 1)).slice(-1)[0];
    source.days(from, to).then(
      (list) => {
        if (!live) return;
        setDays((old) => {
          const next = new Map([...old].filter(([day]) => day < from || day > to));
          for (const day of list) next.set(day.day, day);
          return next;
        });
      },
      () => live && showNotice("月历没能读出来"),
    );
    return () => {
      live = false;
    };
  }, [source, month, version, refreshKey]);

  const loadPlan = useCallback((day: string) => source.plan(day), [source]);
  const loadUpcoming = useCallback((range: string) => {
    const [from, to] = range.split("/");
    return source.upcoming(from, to);
  }, [source]);
  const main = useLoaded(selected, loadPlan, version, refreshKey);
  const popup = useLoaded(opened, loadPlan, version, refreshKey);
  const next = useLoaded<UpcomingItem[]>(upcomingRange, loadUpcoming, version, refreshKey);

  const toPlan = (state: Loaded<DayPlan> | null): PlanState => ({
    plan: state?.data ? overridden(state.data, state.version, overrides) : null,
    failed: !!state?.failed && !state.data,
  });

  const toggleDone = useCallback((id: string, done: boolean) => {
    const mine: Override = { done, until: Infinity };
    // 写入期间又点了一次，就轮到后一次说了算
    const replace = (value: Override | null) => setOverrides((old) => {
      if (old.get(id) !== mine) return old;
      const copy = new Map(old);
      if (value) copy.set(id, value);
      else copy.delete(id);
      return copy;
    });
    setOverrides((old) => new Map(old).set(id, mine));
    source.setDone(id, done).then(
      () => replace({ done, until: reload() }),
      () => {
        replace(null);
        showNotice("没能保存，已恢复原样");
      },
    );
  }, [source, reload]);

  const upcoming = useMemo(() => {
    if (!next?.data) return null;
    return next.data.map((item) => {
      const override = item.kind === "task" ? overrides.get(item.task.id) : undefined;
      if (item.kind !== "task" || !override || next.version >= override.until) return item;
      return { ...item, task: { ...item.task, done: override.done } };
    });
  }, [next, overrides]);

  return { days, main: toPlan(main), popup: toPlan(popup), upcoming, toggleDone, reload };
}
