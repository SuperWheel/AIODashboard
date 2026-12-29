import { dueAt } from "../model/schedule";
import type { CreateTodoParams, Schedule } from "./types";

/** 画板里的「今天」。日历、特殊日、统计的示例都写死在这前后。 */
export const DEMO_TODAY = "2026-12-26";

export interface DemoExtra {
  params: CreateTodoParams;
  doneOn?: string;
}

/** 日历画板里已经过去、全部做完的日子 */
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

const at = (day: string, from: string, to: string): Schedule => ({
  start: { day, time: from }, end: { day, time: to }, all_day: false,
});
const allDay = (day: string): Schedule => ({ start: { day, time: null }, end: { day, time: null }, all_day: true });

/** 今天的日程：一条全天；下午看时，站会已经结束，自习进行中，电影还没开始 */
const TODAY: CreateTodoParams[] = [
  { title: "校园开放日", schedule: allDay(DEMO_TODAY), color: "#C4588F", reminders: [] },
  { title: "站会", schedule: at(DEMO_TODAY, "09:30", "10:00"), color: "#087F5B" },
  { title: "图书馆自习", schedule: at(DEMO_TODAY, "13:30", "18:00"), color: "#6A4FBE", reminders: [15] },
  { title: "看电影", schedule: at(DEMO_TODAY, "19:30", "21:30"), color: "#C08424", reminders: [0, 60] },
];

const COMING: CreateTodoParams[] = [
  {
    title: "和导师开会", schedule: at("2026-12-27", "15:00", "16:00"), reminders: [0, 15],
    tagId: "tag-study", location: "行政楼 302",
  },
  { title: "给奶奶打电话", schedule: dueAt("2026-12-27") },
  { title: "整理衣柜", schedule: dueAt("2026-12-27") },
  { title: "组会", schedule: at("2026-12-28", "10:00", "11:30"), color: "#087F5B" },
  { title: "交体检表", schedule: dueAt("2026-12-29") },
  { title: "年终复盘", schedule: dueAt("2026-12-31", "20:00") },
  { title: "跨年聚餐", schedule: at("2026-12-31", "18:30", "21:00"), color: "#C08424" },
];

/** 总览、待办画板之外，日历画板另外要的条目。 */
export const CALENDAR_EXTRAS: DemoExtra[] = [
  ...Object.entries(PAST).flatMap(([day, titles]) =>
    titles.split(" ").map((title) => ({ params: { title, schedule: dueAt(day) }, doneOn: day })),
  ),
  ...[...TODAY, ...COMING].map((params) => ({ params })),
];
