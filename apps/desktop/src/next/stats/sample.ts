import { monthOf } from "../model/day";
import { percent } from "./describe";
import { daysBetween, shiftMonth } from "./periods";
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
  TagStat,
  WordStat,
} from "./types";

/**
 * 示例数据。本周、本月、今年照画板；画板没画的时间段按固定规则生成，
 * 只求看着合理，每次打开都一样。只给开发时的 ?demo 用，真实数据见 source.ts。
 */
export const SAMPLE_TODAY = "2026-12-26";

/** 画板全年热力图每天的档位：0、1–2、3–4、5–6、7 件以上 */
const YEAR_LEVELS = [
  "2111201201100101111321101120230",
  "1021100121112111211000121120",
  "1131111111223010113210021210123",
  "131112132210012210112221111123",
  "1112320001302010123110112213011",
  "222111123221011011201211121112",
  "2111012101111211100112111112111",
  "1134131103034211012112002122022",
  "111311233312121202112232301101",
  "0311213010101212101231301322321",
  "101212121321211430020002113013",
];
const YEAR_TOTALS = [52, 41, 63, 70, 58, 66, 49, 74, 81, 77, 72, 80];
const YEAR_ON_TIME = [71, 68, 74, 77, 73, 79, 76, 81, 84, 82, 83, 85];
const DECEMBER = [
  3, 2, 4, 3, 1, 0, 5, 3, 4, 2, 3, 2, 1, 6, 3, 2, 4, 5, 1, 2, 5, 3, 4, 6, 2, 4,
];

const MONTH_WORDS =
  "晨跑:22 背单词:12 读论文:9 财管习题:7 健身:5 CPA:5 开题报告:3 导师:2 写日记:2 错题本:2 " +
  "回邮件:2 写周报:2 组会:2 文献综述:1 买菜:1 洗衣服:1 给妈妈回电话:1 给奶奶打电话:1 评测结论:1 整理书桌:1 " +
  "报销:1 体检:1 圣诞聚餐:1 交房租:1 交水电费:1 理发:1 年终复盘:1 跨年聚餐:1";
const YEAR_WORDS =
  "晨跑:118 CPA:74 背单词:60 读论文:47 健身:35 财管:30 会计:26 写周报:17 审计:14 组会:14 " +
  "开题报告:11 实习:11 税法:8 文献综述:8 期末考试:6 写日记:6 经济法:4 简历:4 面试:4 课程论文:4 " +
  "数据分析:3 问卷调研:3 羽毛球:3 买菜:2 做饭:2 读书:2 记账:2 回家:2 旅行:2 体检:1 " +
  "报销:1 答辩:1 游泳:1 复盘:1 交房租:1 洗衣服:1 打扫:1 理发:1 给妈妈回电话:1 志愿者:1";

/** 日期、时间、标签、标题；标签写「-」表示没有标签 */
const WEEK_ITEMS = `
12-21 07:20 健康 晨跑
12-21 09:20 学习 背单词
12-21 10:30 工作 组会
12-21 15:00 学习 文献综述
12-21 20:40 - 整理书桌
12-22 10:05 学习 财管习题
12-22 14:20 工作 回邮件
12-22 19:30 生活 给妈妈回电话
12-23 07:15 健康 晨跑
12-23 09:40 学习 审计第 3 讲
12-23 21:10 学习 背单词
12-23 22:30 - 写日记
12-24 07:20 健康 晨跑
12-24 09:50 学习 审计第 4 讲
12-24 11:10 工作 写周报
12-24 15:40 学习 读论文
12-24 17:05 工作 改组会 PPT
12-24 20:10 学习 CPA 财管：第 6 章习题 30 道
12-25 16:30 工作 评测结论
12-25 21:00 阅读 读书 40 页
12-26 07:30 健康 晨跑
12-26 09:30 学习 背单词
12-26 11:00 生活 洗衣服
12-26 16:10 生活 买菜`;

const POOL = `
07:20 健康 晨跑
09:10 学习 背单词
10:20 工作 组会
11:05 工作 回邮件
14:30 学习 读论文
15:20 学习 财管习题
16:40 生活 买菜
18:30 健康 健身
19:40 生活 给妈妈回电话
20:30 学习 错题本
21:00 阅读 读书 30 页
21:40 - 写日记
10:50 家务 洗衣服
17:10 工作 写周报`;

const PENDING: PendingItem[] = [
  { id: "p1", title: "整理报销单据", late_days: 4, day: "2026-12-22", time: null },
  { id: "p2", title: "回复导师邮件，确认开题时间", late_days: 2, day: "2026-12-24", time: null },
  { id: "p3", title: "预约牙医", late_days: 2, day: "2026-12-24", time: null },
  { id: "p4", title: "把评测结果整理成一页结论", late_days: 0, day: "2026-12-26", time: "16:30" },
  { id: "p5", title: "CPA 财管：第 6 章习题 30 道", late_days: 0, day: "2026-12-26", time: "20:00" },
  { id: "p6", title: "给奶奶打电话", late_days: 0, day: "2026-12-27", time: null },
  { id: "p7", title: "年终复盘", late_days: 0, day: "2026-12-27", time: null },
];

interface SampleItem extends DoneItem {
  tag: string | null;
}

function item(day: string, time: string, tag: string, title: string, n: number): SampleItem {
  return {
    id: `${day}-${n}`,
    title,
    completed_day: day,
    completed_time: time,
    tag: tag === "-" ? null : tag,
  };
}

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  h ^= h >>> 15;
  return Math.imul(h, 2246822519) >>> 0;
}

/** 同一档里有大有小，凑到画板写的月总数为止。 */
function monthCounts(levels: string, total: number): number[] {
  const counts = [...levels].map((l) => [0, 1, 3, 5, 7][Number(l)]);
  let left = total - counts.reduce((sum, n) => sum + n, 0);
  for (let i = 0; left > 0 && i < counts.length; i++) {
    // 11 与月长互质，加出来的一件会散开
    const at = (i * 11) % counts.length;
    if ("123".includes(levels[at])) {
      counts[at]++;
      left--;
    }
  }
  return counts;
}

function buildDays(): Map<string, DayStat> {
  const days = new Map<string, DayStat>();
  for (let index = 0; index < 48; index++) {
    const month = shiftMonth("2023-01", index);
    const slot = index - 36;
    const length = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();
    const counts =
      slot === 11
        ? DECEMBER
        : slot >= 0
          ? monthCounts(YEAR_LEVELS[slot], YEAR_TOTALS[slot])
          : Array.from({ length }, (_, d) => [0, 1, 1, 2, 2, 3, 4, 5][hash(`${month}${d}`) % 8]);
    const total = counts.reduce((sum, n) => sum + n, 0);
    const rate = slot >= 0 ? YEAR_ON_TIME[slot] : 60 + (hash(month) % 15);
    let late = total - Math.round((total * rate) / 100);
    const lates = counts.map(() => 0);
    if (slot === 11) {
      for (const day of [21, 23, 24]) lates[day - 1] = 1;
      late -= 3;
    }
    for (let i = 0; late > 0; i++) {
      const at = (i * 11) % counts.length;
      if (slot === 11 && at >= 20) continue;
      if (lates[at] < counts[at]) {
        lates[at]++;
        late--;
      }
    }
    counts.forEach((done_count, i) => {
      const day = `${month}-${String(i + 1).padStart(2, "0")}`;
      days.set(day, { day, done_count, on_time_count: done_count - lates[i], late_count: lates[i], event_count: 0 });
    });
  }
  return days;
}

const DAYS = buildDays();

function parseItems(text: string): string[][] {
  return text
    .trim()
    .split("\n")
    .map((line) => {
      const parts = line.split(" ");
      const head = parts[0].includes("-") && parts[0].length === 5 ? 3 : 2;
      return [...parts.slice(0, head), parts.slice(head).join(" ")];
    });
}

const WEEK = parseItems(WEEK_ITEMS).map(([day, time, tag, title], n) =>
  item(`2026-${day}`, time, tag, title, n),
);
const POOL_ITEMS = parseItems(POOL);

/** 某天完成的条目，从早到晚。 */
function itemsOf(day: string): SampleItem[] {
  if (day >= "2026-12-21") return WEEK.filter((i) => i.completed_day === day);
  const start = hash(day);
  return Array.from({ length: DAYS.get(day)?.done_count ?? 0 }, (_, n) => {
    const [time, tag, title] = POOL_ITEMS[(start + n * 5) % POOL_ITEMS.length];
    return item(day, time, tag, title, n);
  }).sort((a, b) => (a.completed_time < b.completed_time ? -1 : 1));
}

function bandOf(time: string): DayBand {
  if (time >= "18:00" || time < "05:00") return "evening";
  if (time >= "12:00") return "afternoon";
  return time >= "09:00" ? "morning" : "early";
}

function streaks(days: DayStat[]): { current: number; longest: number } {
  let current = 0;
  let longest = 0;
  for (const { done_count } of days) {
    current = done_count > 0 ? current + 1 : 0;
    longest = Math.max(longest, current);
  }
  return { current, longest };
}

/** 示例里没有日程。 */
function totalsOf(days: DayStat[]) {
  const sum = (key: "done_count" | "on_time_count" | "late_count") => days.reduce((n, d) => n + d[key], 0);
  const [done_count, on_time_count] = [sum("done_count"), sum("on_time_count")];
  return {
    done_count, on_time_count, late_count: sum("late_count"), event_count: 0,
    on_time_rate: done_count > 0 ? percent(on_time_count, done_count) : null,
  };
}

function parseWords(text: string): WordStat[] {
  return text.split(" ").map((pair) => {
    const [word, count] = pair.split(":");
    return { text: word, count: Number(count) };
  });
}

function countBy<T>(list: T[], keyOf: (value: T) => string): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const value of list) {
    const key = keyOf(value);
    groups.set(key, [...(groups.get(key) ?? []), value]);
  }
  return [...groups];
}

const doneAt = (i: SampleItem) => `${i.completed_day} ${i.completed_time}`;
const newestFirst = (list: SampleItem[]) =>
  [...list].sort((a, b) => (doneAt(a) < doneAt(b) ? 1 : -1));

function tagsOf(items: SampleItem[], totals?: Record<string, number>): TagStat[] {
  const tags = countBy(items, (i) => i.tag ?? "").map(([tag, list]) => ({
    tag: tag || null,
    done_count: list.length,
    recent: newestFirst(list).slice(0, 2),
  }));
  if (!totals) return tags;
  return Object.entries(totals).map(([tag, done_count]) => ({
    tag: tag || null,
    done_count,
    recent: tags.find((t) => (t.tag ?? "") === tag)?.recent ?? [],
  }));
}

const MONTH_TAGS = { 学习: 30, 工作: 18, 健康: 12, 生活: 10, 阅读: 3, 家务: 1, "": 6 };
const YEAR_TAGS = { 学习: 290, 工作: 196, 健康: 112, 生活: 98, 阅读: 22, 家务: 10, "": 55 };

function report(period: StatsPeriod): StatsReport {
  const { scope, from } = period;
  const to = period.to < SAMPLE_TODAY ? period.to : SAMPLE_TODAY;
  const days = daysBetween(from, to).map(
    (day) => DAYS.get(day) ?? { day, done_count: 0, on_time_count: 0, late_count: 0, event_count: 0 },
  );
  const items = days.flatMap((d) => itemsOf(d.day));
  const isBoardMonth = scope === "month" && period.key === "2026-12";
  const isBoardYear = scope === "year" && from === "2026-01-01";
  const pending = PENDING.filter((p) => p.day !== null && from <= p.day && p.day <= period.to);
  const { longest } = streaks(days);

  const months: MonthStat[] =
    scope === "year"
      ? countBy(days, (d) => monthOf(d.day)).map(([month, list]) => ({ month, ...totalsOf(list) }))
      : [];
  const bands: BandStat[] =
    scope === "week"
      ? countBy(items, (i) => `${i.completed_day} ${bandOf(i.completed_time)}`).map(([key, list]) => {
          const [day, band] = key.split(" ");
          return { day, band: band as DayBand, items: list };
        })
      : [];
  const tags = tagsOf(items, isBoardMonth ? MONTH_TAGS : isBoardYear ? YEAR_TAGS : undefined);
  // 画板的扇形小窗写的是「背单词 今天、审计第 4 讲 周四」
  const study = tags.find((t) => t.tag === "学习");
  if (study && period.to >= SAMPLE_TODAY) {
    study.recent = ["2026-12-26-21", "2026-12-24-13"].map((id) => WEEK.find((i) => i.id === id)!);
  }

  return {
    ...totalsOf(days),
    // 周数的是整周的剩余；月和年只数到今天为止该做完的
    open_count: scope === "week" ? pending.length : pending.filter((p) => p.day! <= to).length,
    active_days: days.filter((d) => d.done_count > 0).length,
    current_streak: streaks([...DAYS.values()].filter((d) => d.day <= to)).current,
    longest_streak: longest,
    days,
    months,
    bands,
    words:
      scope === "week"
        ? []
        : isBoardMonth
          ? parseWords(MONTH_WORDS)
          : isBoardYear
            ? parseWords(YEAR_WORDS)
            : countBy(items, (i) => i.title).map(([text, list]) => ({ text, count: list.length })),
    tags,
    pending: scope === "week" ? pending : [],
  };
}

function dayItems(day: string): DoneItem[] {
  const list = newestFirst(itemsOf(day));
  if (day !== "2026-12-24") return list;
  // 画板上这天的小窗列的是这三件
  const first = ["CPA 财管：第 6 章习题 30 道", "读论文", "晨跑"];
  return [
    ...first.map((title) => list.find((i) => i.title === title)!),
    ...list.filter((i) => !first.includes(i.title)),
  ];
}

export const sampleStatsSource: StatsSource = {
  sample: true,
  today: SAMPLE_TODAY,
  report: (period) => Promise.resolve(report(period)),
  dayItems: (day) => Promise.resolve(dayItems(day)),
};
