import { dueAt } from "../model/schedule";
import { NO_REPEAT } from "../model/repeat";
import { DAY_COLORS } from "./days";
import type { DaySheetProps } from "./DaySheet";
import type { TodoSheetProps } from "./TodoSheet";
import type { SheetTag, TodoFormValue } from "./types";

/** 标签后端还没有，这里是设计稿里的六个。 */
export const SAMPLE_TAGS: SheetTag[] = [
  { id: "tag_study", name: "学习", color: "#4C97D8" },
  { id: "tag_work", name: "工作", color: "#C7772B" },
  { id: "tag_life", name: "生活", color: "#6A4FBE" },
  { id: "tag_health", name: "健康", color: "#C4588F" },
  { id: "tag_read", name: "阅读", color: "#A3912C" },
  { id: "tag_home", name: "家务", color: "#109E94" },
];

/** 假的「新建标签」：等一会儿再给编号；名字带「失败」的会失败。 */
export async function createSampleTag({ name, color }: { name: string; color: string }): Promise<SheetTag> {
  await new Promise((done) => setTimeout(done, 200));
  if (name.includes("失败")) throw new Error("创建失败");
  return { id: `tag_${Date.now()}`, name, color };
}

/** 设计稿里的「现在」：2026-12-26 下午两点多。 */
export const SAMPLE_NOW = new Date(2026, 11, 26, 14, 20);

const meeting: Partial<TodoFormValue> = {
  kind: "event",
  title: "和导师开会",
  schedule: {
    start: { day: "2026-12-27", time: "15:00" },
    end: { day: "2026-12-27", time: "16:00" },
    all_day: false,
  },
  reminders: [0],
};

const report = (repeat: TodoFormValue["repeat"]): Partial<TodoFormValue> => ({
  title: "改完开题报告",
  schedule: dueAt("2026-12-28", "15:00"),
  reminders: [15],
  repeat,
});

const image = (id: string, title: string, color: string) => ({
  id,
  title,
  file: null,
  preview: `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="68" height="68"><rect width="68" height="68" fill="${color}"/></svg>`)}`,
});

export type SampleBoard =
  | ({ form: "todo" } & Pick<TodoSheetProps, "mode" | "initial" | "presetDate" | "initialPanel">)
  | ({ form: "day" } & Pick<DaySheetProps, "kind" | "initial" | "initialPanel">);

/** 每块画板各自的状态。 */
export const SAMPLE_BOARDS: Record<string, { name: string; sheet: SampleBoard }> = {
  GlassTodoNew: { name: "新建待办", sheet: { form: "todo", mode: "new" } },
  GlassSplitTodoNew: {
    name: "新建待办 · 填好了",
    sheet: {
      form: "todo",
      mode: "new",
      initial: {
        ...report(NO_REPEAT), reminders: [15, 1440], tag_id: "tag_study",
        children: [{ id: null, title: "核对参考文献格式" }],
      },
    },
  },
  GlassSplitTodoNoDue: {
    name: "新建待办 · 不填到期",
    sheet: { form: "todo", mode: "new", initial: { title: "整理书架" } },
  },
  GlassSplitRemind: {
    name: "提醒",
    sheet: { form: "todo", mode: "new", initial: { ...report(NO_REPEAT), reminders: [15, 1440] }, initialPanel: "remind" },
  },
  GlassTodoEdit: {
    name: "编辑待办",
    sheet: {
      form: "todo",
      mode: "edit",
      initial: {
        title: "CPA 财管：第 6 章习题 30 道",
        notes: "做完对一遍答案，错题抄到错题本。",
        schedule: dueAt("2026-12-26", "20:00"),
        reminders: [0],
        tag_id: "tag_study",
        links: [{ id: "att_1", url: "https://www.cicpa.org.cn/", title: "第 6 章讲义" }],
        images: [image("att_2", "错题 1", "#D9E6F2"), image("att_3", "错题 2", "#E6DFF3")],
      },
    },
  },
  GlassTodoEditChildren: {
    name: "编辑待办 · 有子任务",
    sheet: {
      form: "todo",
      mode: "edit",
      initial: { ...report(NO_REPEAT), children: [{ id: "child_1", title: "核对参考文献格式" }] },
    },
  },
  GlassSplitEventNew: {
    name: "新建日程",
    sheet: {
      form: "todo",
      mode: "new",
      initial: {
        ...meeting,
        schedule: { start: { day: "2026-12-28", time: "15:00" }, end: { day: "2026-12-28", time: "16:00" }, all_day: false },
        reminders: [15],
        location: "行政楼 302",
      },
    },
  },
  GlassEventEdit: {
    name: "编辑日程",
    sheet: { form: "todo", mode: "edit", initial: { ...meeting, color: DAY_COLORS[4].value, location: "行政楼 302" } },
  },
  GlassEventDate: {
    name: "新建日程 · 选日期",
    sheet: { form: "todo", mode: "new", initial: meeting, initialPanel: "startDay" },
  },
  GlassEventTime: {
    name: "新建日程 · 选时间",
    sheet: { form: "todo", mode: "new", initial: meeting, initialPanel: "startTime" },
  },
  GlassRepeat: {
    name: "重复 · 预设",
    sheet: {
      form: "todo", mode: "new", initialPanel: "repeat",
      initial: report({ unit: "weekly", interval: 1, weekdays: [] }),
    },
  },
  GlassRepeatCustom: {
    name: "重复 · 自定义",
    sheet: {
      form: "todo", mode: "new", initialPanel: "repeat",
      initial: report({ unit: "weekly", interval: 2, weekdays: [1, 3] }),
    },
  },
  GlassEventCountdown: {
    name: "新建倒数日",
    sheet: {
      form: "day",
      kind: "countdown",
      initial: {
        title: "开题答辩",
        color: DAY_COLORS[3].value,
        date: "2027-03-15",
        remind: { days_before: [3, 0], time: "10:00" },
      },
      initialPanel: "date",
    },
  },
  GlassEventBirthday: {
    name: "新建生日",
    sheet: { form: "day", kind: "birthday", initial: { title: "妈妈生日", date: "1974-12-31" } },
  },
  GlassEventAnniv: {
    name: "新建纪念日",
    sheet: {
      form: "day",
      kind: "anniversary",
      initial: { title: "在一起", color: DAY_COLORS[1].value, date: "2023-12-27" },
    },
  },
  GlassEventColor: {
    name: "新建纪念日 · 调颜色",
    sheet: {
      form: "day",
      kind: "anniversary",
      initial: { title: "在一起", color: "#E08A5B", date: "2023-12-27" },
      initialPanel: "color",
    },
  },
};
