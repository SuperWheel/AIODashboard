import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePolling } from "../../hooks";
import type { TodoSource } from "../api/source";
import type { DayAgenda, DayCounts } from "../api/types";
import { monthsBetween } from "../model/day";
import { buildHeatmap, heatmapRange } from "../model/heatmap";
import {
  applyDone,
  buildTodayTasks,
  countAttachments,
  type AttachmentCounts,
} from "../model/tasks";
import type { HeatmapModel, TaskItem } from "../model/types";
import { showNotice } from "../shell/Notice";

const AGENDA_POLL_MS = 4000;
/** 热力图要读五六个月的汇总，变化又慢，不跟着日程一起轮询 */
const HEAT_POLL_MS = 60_000;

/** 按日视图不带附件数量，只能逐条查详情；后端给出数量后这里自动不再多查。 */
async function loadAttachmentCounts(
  source: TodoSource,
  agenda: DayAgenda,
): Promise<Map<string, AttachmentCounts>> {
  const missing = [...agenda.carried, ...agenda.planned, ...agenda.completed_earlier].filter(
    (v) => v.link_count === undefined || v.image_count === undefined,
  );
  const entries = await Promise.all(
    missing.map(async (v) => {
      try {
        return [v.id, countAttachments((await source.show(v.id)).attachments)] as const;
      } catch {
        // 单条查不到（例如刚被删除）只是少一段副文字，不影响整页
        return null;
      }
    }),
  );
  return new Map(entries.filter((e) => e !== null));
}

export interface HomeData {
  /** null = 还没读到过 */
  tasks: TaskItem[] | null;
  heatmap: HeatmapModel;
  failed: boolean;
  reload: () => void;
  toggleDone: (id: string, done: boolean) => void;
}

export function useHomeData(
  source: TodoSource,
  today: string,
  active: boolean,
  refreshKey: number,
): HomeData {
  const [loaded, setLoaded] = useState<{ day: string; tasks: TaskItem[] } | null>(null);
  const [counts, setCounts] = useState<DayCounts[]>([]);
  const [failed, setFailed] = useState(false);
  // 每次读取或写入都递增：迟到的旧结果不能盖掉刚勾选的状态
  const version = useRef(0);
  const pendingWrites = useRef(0);

  const loadAgenda = useCallback(async () => {
    if (pendingWrites.current > 0) return;
    const mine = ++version.current;
    try {
      const agenda = await source.dayAgenda(today);
      const attachments = await loadAttachmentCounts(source, agenda);
      if (mine !== version.current) return;
      setLoaded({ day: today, tasks: buildTodayTasks(agenda, attachments) });
      setFailed(false);
    } catch (e) {
      if (mine !== version.current) return;
      console.error("[next] 读取今天的待办失败", e);
      setFailed(true);
    }
  }, [source, today]);

  const heatVersion = useRef(0);
  const loadHeat = useCallback(async () => {
    const mine = ++heatVersion.current;
    const { from, to } = heatmapRange(today);
    try {
      const months = await Promise.all(monthsBetween(from, to).map((m) => source.monthSummary(m)));
      if (mine === heatVersion.current) setCounts(months.flat());
    } catch (e) {
      console.error("[next] 读取热力图失败", e);
    }
  }, [source, today]);

  usePolling(
    () => {
      if (active) void loadAgenda();
    },
    AGENDA_POLL_MS,
    [loadAgenda, active, refreshKey],
  );
  usePolling(
    () => {
      if (active) void loadHeat();
    },
    HEAT_POLL_MS,
    [loadHeat, active, refreshKey],
  );

  const toggleDone = useCallback(
    (id: string, done: boolean) => {
      version.current++;
      pendingWrites.current++;
      setLoaded((cur) => cur && { ...cur, tasks: applyDone(cur.tasks, id, done) });
      void source
        .setDone(id, done)
        .catch((e: unknown) => {
          console.error("[next] 更新待办失败", e);
          showNotice(done ? "没能标记完成，已恢复原样" : "没能取消完成，已恢复原样");
        })
        .finally(() => {
          pendingWrites.current--;
          void loadAgenda();
          void loadHeat();
        });
    },
    [source, loadAgenda, loadHeat],
  );

  useEffect(() => {
    return () => {
      version.current++;
      heatVersion.current++;
    };
  }, []);

  const heatmap = useMemo(() => buildHeatmap(counts, today), [counts, today]);

  return {
    // 跨过零点后，昨天的列表不能冒充今天的
    tasks: loaded?.day === today ? loaded.tasks : null,
    heatmap,
    failed,
    reload: () => {
      void loadAgenda();
      void loadHeat();
    },
    toggleDone,
  };
}
