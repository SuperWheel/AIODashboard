import { useEffect, useMemo, useRef, useState } from "react";
import type { TodoSource } from "../api/source";
import type { TodoHeatmap } from "../api/types";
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
): TaskList & { heatmap: HeatmapModel } {
  const list = useTaskList(loadToday, source, today, active, refreshKey);
  const [counts, setCounts] = useState<TodoHeatmap["days"]>([]);

  const latest = useRef(source);
  latest.current = source;
  const alive = useRef(false);
  const [loadHeat] = useState(() =>
    singleFlight(async () => {
      if (!alive.current) return;
      try {
        const { days } = await latest.current.heatmap(HEATMAP_WEEKS);
        if (alive.current) setCounts(days);
      } catch (e) {
        console.error("[next] 读取热力图失败", e);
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

  const heatmap = useMemo(() => buildHeatmap(counts, today), [counts, today]);
  return { ...list, heatmap };
}
