import { useEffect, useMemo, useRef, useState } from "react";
import type { TodoSource } from "../api/source";
import type { TodoHeatmap } from "../api/types";
import type { WeekStart } from "../model/day";
import { buildHeatmap, HEATMAP_WEEKS } from "../model/heatmap";
import { buildTodayTasks } from "../model/tasks";
import type { HeatmapModel } from "../model/types";
import { singleFlight } from "./singleFlight";
import { usePoll } from "./usePoll";
import { loadTags, useTaskList, type TaskList, type TaskPage } from "./useTaskList";

/** 热力图变化慢，不跟着日程一起轮询 */
const HEAT_POLL_MS = 60_000;

async function loadToday(source: TodoSource, today: string): Promise<TaskPage> {
  const [agenda, tags] = await Promise.all([source.dayAgenda(today), loadTags(source)]);
  return { tasks: buildTodayTasks(agenda, tags), tags };
}

export function useHomeData(
  source: TodoSource,
  today: string,
  active: boolean,
  refreshKey: number,
  weekStart: WeekStart,
): TaskList & { heatmap: HeatmapModel } {
  const list = useTaskList(loadToday, source, today, active, refreshKey);
  const [heat, setHeat] = useState<Pick<TodoHeatmap, "days" | "streak_days"> | null>(null);

  const latest = useRef(source);
  latest.current = source;
  const alive = useRef(false);
  const [loadHeat] = useState(() =>
    singleFlight(async () => {
      if (!alive.current) return;
      try {
        // 后端从周一起算。每周从周日开始时第一列会早一天，所以多要一周
        const next = await latest.current.heatmap(HEATMAP_WEEKS + 1);
        if (alive.current) setHeat(next);
      } catch (e) {
        console.error("[next] 读取热力图失败", e);
        if (alive.current) setHeat(current => current ?? { days: [], streak_days: 0 });
      }
    }),
  );
  // 必须排在 usePoll 之前：首次读取要看到 alive = true
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  usePoll(loadHeat, HEAT_POLL_MS, active, [source, today, refreshKey, list.writes]);

  // 空网格保留高度，首次读取结束后再让 StaggerCells 播放。
  const heatmap = useMemo<HeatmapModel>(
    () => heat === null ? { cells: [], total: 0, streak: 0 } : buildHeatmap(heat, today, HEATMAP_WEEKS, weekStart),
    [heat, today, weekStart],
  );
  return { ...list, heatmap };
}
