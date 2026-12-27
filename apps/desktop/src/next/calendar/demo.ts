import { addDays } from "../model/day";
import { openFirst } from "../model/tasks";
import type { TaskItem } from "../model/types";
import { daysBetween } from "./dates";
import { workLevel } from "./layout";
import type { CalendarDay, CalendarEntry, CalendarSource, CalendarSpecial, EntryKind } from "./types";

/** 示例数据照画板 GlassCalendar* 的内容，画板里的「今天」。 */
export const DEMO_TODAY = "2026-12-26";

interface DemoTask {
  day: string;
  short: string;
  title?: string;
  time?: string;
  done?: boolean;
  notes?: string;
  links?: number;
  images?: number;
}

/** 已经过去、全部做完的日子：画板只写了格子里的短名 */
const PAST: Record<string, string> = {
  "2026-11-30": "晨跑",
  "2026-12-01": "晨跑 交房租",
  "2026-12-02": "背单词",
  "2026-12-03": "读论文 健身",
  "2026-12-04": "写周报 晨跑",
  "2026-12-05": "买菜",
  "2026-12-07": "组会 晨跑",
  "2026-12-08": "财管习题",
  "2026-12-09": "背单词 健身",
  "2026-12-10": "读论文",
  "2026-12-11": "写周报",
  "2026-12-12": "理发",
  "2026-12-14": "组会 晨跑 财管习题",
  "2026-12-15": "交水电费",
  "2026-12-16": "背单词",
  "2026-12-17": "读论文 健身",
  "2026-12-18": "写周报 晨跑",
  "2026-12-19": "买菜",
  "2026-12-20": "洗衣服",
  "2026-12-21": "组会 晨跑 财管习题",
  "2026-12-22": "背单词",
  "2026-12-23": "读论文 健身 写日记",
  "2026-12-25": "圣诞聚餐 写周报",
};

const RECENT: DemoTask[] = [
  { day: "2026-12-24", short: "回导师邮件" },
  { day: "2026-12-24", short: "晨跑", time: "07:00", done: true },
  { day: "2026-12-26", short: "评测结论", title: "把评测结果整理成一页结论", time: "16:30" },
  {
    day: "2026-12-26",
    short: "财管习题",
    title: "CPA 财管：第 6 章习题 30 道",
    time: "20:00",
    notes: "做完对一遍答案，错题抄到错题本，重点看资本成本那几道。",
    links: 1,
    images: 2,
  },
  { day: "2026-12-26", short: "预约体检", title: "预约周五的体检", done: true },
  { day: "2026-12-26", short: "给妈妈回电话", done: true },
  { day: "2026-12-26", short: "晨跑", time: "07:00", done: true },
  { day: "2026-12-26", short: "提交报销单", done: true },
  { day: "2026-12-27", short: "导师开会", title: "和导师开会", time: "15:00–16:00" },
  { day: "2026-12-27", short: "开题报告", title: "改完开题报告", time: "15:00 前" },
  { day: "2026-12-27", short: "给奶奶打电话", time: "晚上" },
  { day: "2026-12-27", short: "整理书桌" },
  { day: "2026-12-28", short: "组会", time: "10:00–11:30" },
  { day: "2026-12-29", short: "交体检表" },
  { day: "2026-12-31", short: "年终复盘", time: "20:00" },
  { day: "2026-12-31", short: "跨年聚餐", time: "18:30–21:00" },
  { day: "2027-01-01", short: "去体检", time: "上午" },
];

const SPECIALS: CalendarSpecial[] = [
  {
    id: "demo-anniversary",
    kind: "anniversary",
    day: "2026-12-27",
    title: "在一起 3 周年",
    short: "在一起",
    detail: "2023 年 12 月 27 日起",
    color: "#C4588F",
  },
  {
    id: "demo-birthday",
    kind: "birthday",
    day: "2026-12-31",
    title: "妈妈生日",
    short: "妈妈生日",
    detail: null,
    color: "#C08424",
  },
];

type Row = TaskItem & { short: string };

function buildRows(): Row[] {
  const past = Object.entries(PAST).flatMap(([day, names]) =>
    names.split(" ").map((short): DemoTask => ({ day, short, done: true })),
  );
  return [...past, ...RECENT].map((t, i) => ({
    id: `demo-${i}`,
    short: t.short,
    title: t.title ?? t.short,
    notes: t.notes ?? "",
    done: t.done ?? false,
    day: t.day,
    time: t.time ?? null,
    overdueDays: 0,
    linkCount: t.links ?? 0,
    imageCount: t.images ?? 0,
    createdAt: "2026-12-24T02:00:00Z",
    children: [],
  }));
}

function entryKind(task: TaskItem): EntryKind {
  if (task.done) return "done";
  if (task.overdueDays > 0) return "late";
  return task.time?.includes("–") ? "timed" : "open";
}

const between = (day: string, from: string, to: string) => day >= from && day <= to;

export function createDemoCalendar(today = DEMO_TODAY): CalendarSource {
  let rows = buildRows();
  const task = ({ short: _, ...rest }: Row): TaskItem => ({
    ...rest,
    overdueDays: rest.done ? 0 : Math.max(0, daysBetween(rest.day, today)),
  });

  return {
    async days(from, to) {
      const result: CalendarDay[] = [];
      for (let day = from; day <= to; day = addDays(day, 1)) {
        const own = openFirst(rows.filter((r) => r.day === day));
        const specials = SPECIALS.filter((s) => s.day === day);
        if (!own.length && !specials.length) continue;
        result.push({
          day,
          level: workLevel(own.length),
          total: own.length,
          open: own.filter((r) => !r.done).length,
          entries: own.map((r): CalendarEntry => ({
            id: r.id,
            label: r.short,
            kind: entryKind(task(r)),
          })),
          specials,
        });
      }
      return result;
    },
    async plan(day) {
      return {
        day,
        specials: SPECIALS.filter((s) => s.day === day),
        tasks: openFirst(rows.filter((r) => r.day === day).map(task)),
      };
    },
    async upcoming(from, to) {
      const tasks = rows
        .filter((r) => !r.done && between(r.day, from, to))
        .map((r) => ({ kind: "task" as const, day: r.day, task: task(r) }));
      const specials = SPECIALS.filter((s) => between(s.day, from, to))
        .map((s) => ({ kind: "special" as const, day: s.day, special: s }));
      return [...specials, ...tasks].sort((a, b) => a.day.localeCompare(b.day));
    },
    async setDone(id, done) {
      rows = rows.map((r) => (r.id === id ? { ...r, done } : r));
    },
  };
}
