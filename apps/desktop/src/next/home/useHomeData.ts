import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { singleFlight } from "./singleFlight";
import { usePoll } from "./usePoll";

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

/** 还没被服务端数据确认的勾选。settled = 写入已成功，等下一次读取来接手。 */
interface PendingDone {
  done: boolean;
  settled: boolean;
}

export function useHomeData(
  source: TodoSource,
  today: string,
  active: boolean,
  refreshKey: number,
): HomeData {
  // 服务端数据和本地勾选分两层放：写入失败时撤掉勾选即可，延期天数这类信息不会丢
  const [loaded, setLoaded] = useState<{ day: string; tasks: TaskItem[] } | null>(null);
  const [pending, setPending] = useState<ReadonlyMap<string, PendingDone>>(new Map());
  const [counts, setCounts] = useState<DayCounts[]>([]);
  const [failed, setFailed] = useState(false);

  // 读取可能在换日或卸载之后才轮到，必须用当时的日期，而不是发起时的
  const current = useRef({ source, today, pending });
  current.current = { source, today, pending };
  const alive = useRef(false);

  const [loadAgenda] = useState(() =>
    singleFlight(async () => {
      if (!alive.current) return;
      const { source: from, today: day, pending: before } = current.current;
      try {
        const agenda = await from.dayAgenda(day);
        const attachments = await loadAttachmentCounts(from, agenda);
        if (!alive.current) return;
        setLoaded({ day, tasks: buildTodayTasks(agenda, attachments) });
        setFailed(false);
        // 只撤掉读取开始前就写成功的勾选；同一条之后又点过的是新对象，保留
        setPending((now) => {
          const next = new Map([...now].filter(([id, p]) => !(p.settled && before.get(id) === p)));
          return next.size === now.size ? now : next;
        });
      } catch (e) {
        console.error("[next] 读取今天的待办失败", e);
        if (alive.current) setFailed(true);
      }
    }),
  );

  const [loadHeat] = useState(() =>
    singleFlight(async () => {
      if (!alive.current) return;
      const { source: from, today: day } = current.current;
      const range = heatmapRange(day);
      try {
        const months = await Promise.all(
          monthsBetween(range.from, range.to).map((m) => from.monthSummary(m)),
        );
        if (alive.current) setCounts(months.flat());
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

  usePoll(loadAgenda, AGENDA_POLL_MS, active, [source, today, refreshKey]);
  usePoll(loadHeat, HEAT_POLL_MS, active, [source, today, refreshKey]);

  // 写成功的勾选进入 state 之后再读，读取才知道可以撤掉哪些
  const settledCount = [...pending.values()].filter((p) => p.settled).length;
  useEffect(() => {
    if (settledCount === 0) return;
    loadAgenda(true);
    loadHeat(true);
  }, [settledCount, loadAgenda, loadHeat]);

  // 写入排队执行：连续点「完成、取消」时，最后落库的一定是最后一次点的
  const writes = useRef<Promise<void>>(Promise.resolve());
  const toggleDone = useCallback(
    (id: string, done: boolean) => {
      const mine: PendingDone = { done, settled: false };
      setPending((now) => new Map(now).set(id, mine));
      const finish = (ok: boolean) =>
        setPending((now) => {
          if (now.get(id) !== mine) return now;
          const next = new Map(now);
          if (ok) next.set(id, { done, settled: true });
          else next.delete(id);
          return next;
        });
      writes.current = writes.current.then(async () => {
        try {
          await source.setDone(id, done);
          finish(true);
        } catch (e) {
          console.error("[next] 更新待办失败", e);
          finish(false);
          showNotice(done ? "没能标记完成，已恢复原样" : "没能取消完成，已恢复原样");
          loadAgenda(true);
        }
      });
    },
    [source, loadAgenda],
  );

  const tasks = useMemo(() => {
    // 跨过零点后，昨天的列表不能冒充今天的
    if (loaded?.day !== today) return null;
    return [...pending].reduce((list, [id, p]) => applyDone(list, id, p.done), loaded.tasks);
  }, [loaded, pending, today]);
  const heatmap = useMemo(() => buildHeatmap(counts, today), [counts, today]);

  return {
    tasks,
    heatmap,
    failed,
    reload: () => {
      loadAgenda(true);
      loadHeat(true);
    },
    toggleDone,
  };
}
