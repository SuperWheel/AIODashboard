import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { applyDeleted, applyDone } from "../model/tasks";
import type { TaskItem } from "../model/types";
import { showNotice } from "../shell/Notice";
import type { CalendarDay, CalendarSource, DayPlan } from "./types";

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
  refresh: string,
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
  }, [key, load, version, refresh]);
  return state && state.key === key ? state : null;
}

/** 勾选和删除先改界面。until 是写入完成后那次重读的版本，读到它就以读到的为准。 */
interface Override {
  change: { done: boolean } | "deleted";
  until: number;
}
type Overrides = ReadonlyMap<string, Override>;

function overridden(tasks: TaskItem[], version: number, overrides: Overrides): TaskItem[] {
  let list = tasks;
  for (const [id, { change, until }] of overrides) {
    if (version >= until) continue;
    list = change === "deleted" ? applyDeleted(list, new Set([id])) : applyDone(list, id, change.done);
  }
  return list;
}

export interface PlanState {
  plan: DayPlan | null;
  failed: boolean;
}

export interface CalendarQuery {
  /** 格子要读的范围，首尾都含 */
  from: string;
  to: string;
  selected: string;
  /** 整月展开时弹出小卡片的那天 */
  opened: string | null;
  /** 「接下来」的起止「from/to」，null = 现在不显示 */
  upcoming: string | null;
  refreshKey: number;
  /** 现在是第几分钟（minuteOf）。过一个整分就重读：到点后日程的状态和逾期由后端算，这里不比钟点 */
  minute: number;
}

export function useCalendar(
  source: CalendarSource,
  { from, to, selected, opened, upcoming: upcomingRange, refreshKey, minute }: CalendarQuery,
) {
  const refresh = `${refreshKey}/${minute}`;
  const [version, setVersion] = useState(0);
  const counter = useRef(0);
  const reload = useCallback(() => {
    counter.current += 1;
    setVersion(counter.current);
    return counter.current;
  }, []);
  const [overrides, setOverrides] = useState<Overrides>(new Map());

  const [days, setDays] = useState<ReadonlyMap<string, CalendarDay>>(new Map());
  useEffect(() => {
    let live = true;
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
  }, [source, from, to, version, refresh]);

  const loadPlan = useCallback((day: string) => source.plan(day), [source]);
  const loadUpcoming = useCallback((range: string) => {
    const [start, end] = range.split("/");
    return source.upcoming(start, end);
  }, [source]);
  const main = useLoaded(selected, loadPlan, version, refresh);
  const popup = useLoaded(opened, loadPlan, version, refresh);
  const next = useLoaded<TaskItem[]>(upcomingRange, loadUpcoming, version, refresh);

  const toPlan = (state: Loaded<DayPlan> | null): PlanState => ({
    plan: state?.data
      ? { ...state.data, tasks: overridden(state.data.tasks, state.version, overrides) }
      : null,
    failed: !!state?.failed && !state.data,
  });

  const write = useCallback(
    (id: string, change: Override["change"], run: () => Promise<void>, failure: string) => {
      const mine: Override = { change, until: Infinity };
      // 写入期间又点了一次，就轮到后一次说了算
      const replace = (value: Override | null) => setOverrides((old) => {
        if (old.get(id) !== mine) return old;
        const copy = new Map(old);
        if (value) copy.set(id, value);
        else copy.delete(id);
        return copy;
      });
      setOverrides((old) => new Map(old).set(id, mine));
      run().then(
        () => replace({ change, until: reload() }),
        () => {
          replace(null);
          showNotice(failure);
        },
      );
    },
    [reload],
  );
  const toggleDone = useCallback(
    (id: string, done: boolean) =>
      write(id, { done }, () => source.setDone(id, done), "没能保存，已恢复原样"),
    [source, write],
  );
  const remove = useCallback(
    (ids: string[], after?: () => void) => {
      for (const id of ids) {
        write(id, "deleted", async () => {
          await source.remove(id);
          after?.();
        }, "没能删除，已恢复原样");
      }
    },
    [source, write],
  );

  const upcoming = useMemo(
    () => (next?.data ? overridden(next.data, next.version, overrides) : null),
    [next, overrides],
  );
  const mainPlan = toPlan(main);
  const popupPlan = toPlan(popup);
  // 长按详情和左滑确认要在眼前的几份清单里找到那一条
  const tasks = [...(mainPlan.plan?.tasks ?? []), ...(popupPlan.plan?.tasks ?? []), ...(upcoming ?? [])];

  return { days, main: mainPlan, popup: popupPlan, upcoming, tasks, toggleDone, remove, reload };
}
