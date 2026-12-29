import { invoke } from "@tauri-apps/api/core";
import type { TodoKind, TodoView } from "../api/types";
import { weekdayIndex } from "../model/day";
import { taskKey } from "../model/repeat";
import { firstDay } from "../model/schedule";
import type {
  BandStat,
  DayBand,
  DayStat,
  DoneItem,
  MonthStat,
  PendingItem,
  StatsPeriod,
  StatsReport,
  StatsSource,
} from "./types";

type Counts = Pick<MonthStat, "done_count" | "on_time_count" | "late_count" | "event_count" | "on_time_rate">;

/** 后端的 StatsReport（变更包 014），只列用到的字段。 */
interface ReportRecord extends Counts {
  from: string;
  to: string;
  today: string;
  open_count: number;
  active_days: number;
  /** 这段时间不含今天时为 null */
  current_streak: number | null;
  longest_streak: number;
  /** 周、月逐日，年逐月 */
  series: (Counts & { key: string; is_future: boolean })[];
  day_heatmap: { day: string; done_count: number; is_future: boolean }[];
  tags: { tag_id: string | null; name: string; color: string; done_count: number }[];
  open_items: TodoView[];
  words: { word: string; count: number }[];
}

interface CompletedRecord extends DoneItem {
  kind: TodoKind;
  occurrence_day?: string | null;
  /** 全天的日程为 null */
  band: DayBand | null;
  /** 已按父任务补上，和 tags 的归类一致 */
  tag_id: string | null;
  /** 日程恒为 true，数按时的件数时要先去掉日程 */
  on_time: boolean;
}

const SUNDAY = 6;

function reportArgs({ key, scope, from }: StatsPeriod) {
  if (key === "rolling") return { scope, rolling: true };
  if (scope !== "week") return { scope, anchor: from };
  return { scope, anchor: from, weekStart: weekdayIndex(from) === SUNDAY ? "sunday" : "monday" };
}

async function completed(from: string, to: string): Promise<CompletedRecord[]> {
  const items = await invoke<CompletedRecord[]>("stats_completed", { from, to });
  // 重复待办的几次编号相同，小窗里要各算一行
  return items.map((item) => ({
    ...item, id: taskKey(item.id, item.occurrence_day ? { day: item.occurrence_day } : null),
  }));
}

function toBands(items: CompletedRecord[]): BandStat[] {
  const cells = new Map<string, BandStat>();
  for (const item of items) {
    if (!item.band) continue;
    const key = `${item.completed_day} ${item.band}`;
    const cell = cells.get(key) ?? { day: item.completed_day, band: item.band, items: [] };
    cell.items.push(item);
    cells.set(key, cell);
  }
  return [...cells.values()];
}

/** 全年逐日只给件数，按时、顺延和日程各几件从明细里数。 */
function toYearDays(cells: ReportRecord["day_heatmap"], items: CompletedRecord[]): DayStat[] {
  const byDay = new Map<string, Pick<DayStat, "on_time_count" | "late_count" | "event_count">>();
  for (const { completed_day, kind, on_time } of items) {
    const counts = byDay.get(completed_day) ?? { on_time_count: 0, late_count: 0, event_count: 0 };
    counts[kind === "event" ? "event_count" : on_time ? "on_time_count" : "late_count"]++;
    byDay.set(completed_day, counts);
  }
  return cells
    .filter((cell) => !cell.is_future)
    .map(({ day, done_count }) => ({
      day, done_count, ...(byDay.get(day) ?? { on_time_count: 0, late_count: 0, event_count: 0 }),
    }));
}

const countsOf = ({ done_count, on_time_count, late_count, event_count, on_time_rate }: Counts): Counts =>
  ({ done_count, on_time_count, late_count, event_count, on_time_rate });

function toPending({ id, title, overdue_days, effective }: TodoView): PendingItem {
  return {
    id,
    title,
    late_days: overdue_days,
    day: firstDay(effective),
    time: effective.start?.time ?? effective.end?.time ?? null,
  };
}

export const tauriStatsSource: StatsSource = {
  async report(period): Promise<StatsReport> {
    const record = await invoke<ReportRecord>("stats_report", reportArgs(period));
    const until = record.to < record.today ? record.to : record.today;
    const items = await completed(record.from, until);
    const reached = record.series.filter((point) => !point.is_future);
    const yearly = period.scope === "year";
    return {
      ...countsOf(record),
      open_count: record.open_count,
      active_days: record.active_days,
      current_streak: record.current_streak ?? 0,
      longest_streak: record.longest_streak,
      days: yearly
        ? toYearDays(record.day_heatmap, items)
        : reached.map(({ key, done_count, on_time_count, late_count, event_count }) =>
          ({ day: key, done_count, on_time_count, late_count, event_count })),
      months: yearly
        ? reached.map((point) => ({ month: point.key, ...countsOf(point) }))
        : [],
      bands: period.scope === "week" ? toBands(items) : [],
      words: record.words.map(({ word, count }) => ({ text: word, count })),
      tags: record.tags.map(({ tag_id, name, color, done_count }) => ({
        id: tag_id,
        tag: tag_id === null ? null : name,
        color,
        done_count,
        recent: items.filter((item) => item.tag_id === tag_id).slice(0, 2),
      })),
      pending: record.open_items.map(toPending),
    };
  },
  dayItems: (day) => completed(day, day),
};
