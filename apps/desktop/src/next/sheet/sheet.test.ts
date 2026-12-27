import { describe, expect, it } from "vitest";
import { hexToHsv, hsvToHex, normalizeHex } from "./color";
import { addMinutes, clampedDay, diffDays, monthCells, nextHour, shiftMonth } from "./dates";
import { dayDistance, dayRemindText, defaultDayValue, nextOccurrence, toggleRemindDay } from "./days";
import {
  canRemind, clearEnd, clearStart, dayPillText, draftOf, EMPTY_SCHEDULE, presetSchedule, remindText,
  scheduleProblem, scheduleText, setAllDay, setEndDay, setEndTime, setStartDay, setStartPeriod,
  setStartTime, toSchedule, type ScheduleDraft,
} from "./schedule";
import type { Schedule, TodoFormValue } from "./types";
import { EMPTY_TODO, normalizeUrl, toCreateParams, todoChanges } from "./value";

const today = "2026-12-26";
const ctx = { today };
const child = { today, child: true };
const empty = draftOf(EMPTY_SCHEDULE);
const meeting: Schedule = {
  start: { day: "2026-12-27", time: "15:00", period: null },
  end: { day: "2026-12-27", time: "16:00" },
  all_day: false,
};
const at = (d: Partial<ScheduleDraft>): ScheduleDraft => ({ ...empty, ...d });

describe("日期换算", () => {
  it("月历从周一开始", () => {
    const cells = monthCells("2026-12");
    expect(cells.slice(0, 2)).toEqual([null, "2026-12-01"]);
    expect(cells).toHaveLength(32);
    expect(monthCells("2026-06")[0]).toBe("2026-06-01");
  });
  it("跨月、跨年、跨零点", () => {
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(clampedDay(2027, 2, 31)).toBe("2027-02-28");
    expect(clampedDay(2028, 2, 31)).toBe("2028-02-29");
    expect(addMinutes("2026-12-31", "23:30", 60)).toEqual({ day: "2027-01-01", time: "00:30" });
    expect(addMinutes("2027-01-01", "00:30", -60)).toEqual({ day: "2026-12-31", time: "23:30" });
    expect(diffDays("2023-12-27", today)).toBe(1095);
  });
  it("下一个整点不跳到第二天", () => {
    expect(nextHour("14:20")).toBe("15:00");
    expect(nextHour("23:40")).toBe("23:00");
  });
});

describe("填开始和结束", () => {
  it("只填时间时补上今天，子任务不补", () => {
    expect(setStartTime(empty, "20:00", ctx).startDay).toBe(today);
    expect(setEndTime(empty, "15:00", ctx).endDay).toBe(today);
    expect(setStartTime(empty, "20:00", child).startDay).toBeNull();
  });
  it("改开始时保持时长", () => {
    const d = setStartTime(draftOf(meeting), "23:30", ctx);
    expect([d.endDay, d.endTime]).toEqual(["2026-12-28", "00:30"]);
    expect(setStartDay(draftOf(meeting), "2026-12-30").endDay).toBe("2026-12-30");
  });
  it("原本就反了的不套用时长", () => {
    const bad = at({ startDay: today, startTime: "15:00", endDay: today, endTime: "14:00" });
    expect(setStartTime(bad, "13:00", ctx).endTime).toBe("14:00");
  });
  it("一头有时间、另一头只有日期时补上", () => {
    const start = at({ startDay: today, startTime: "15:00" });
    expect(setEndDay(start, today).endTime).toBe("16:00");
    expect(setEndDay(start, "2026-12-28").endTime).toBe("15:00");
    const end = at({ endDay: today, endTime: "15:00" });
    expect(setStartDay(end, today).startTime).toBe("14:00");
    expect(setStartDay(end, "2026-12-25").startTime).toBe("15:00");
  });
  it("时段清掉结束和具体时间；再选时间就清掉时段", () => {
    const d = setStartPeriod(draftOf(meeting), "evening", ctx);
    expect(toSchedule(d)).toEqual({
      start: { day: "2026-12-27", time: null, period: "evening" }, end: null, all_day: false,
    });
    expect(setStartTime(d, "19:00", ctx).startPeriod).toBeNull();
  });
  it("全天留着时间，关掉就回来", () => {
    const on = setAllDay(draftOf(meeting), true, ctx);
    expect(toSchedule(on)).toEqual({
      start: { day: "2026-12-27", time: null, period: null },
      end: { day: "2026-12-27", time: null },
      all_day: true,
    });
    expect(toSchedule(setAllDay(on, false, ctx))).toEqual(meeting);
    expect(setAllDay(empty, true, ctx).startDay).toBe(today);
    expect(setAllDay(at({ endDay: "2026-12-30" }), true, ctx).startDay).toBe("2026-12-30");
  });
  it("清空开始后不再是全天", () => {
    const d = clearStart(setAllDay(draftOf(meeting), true, ctx));
    expect(toSchedule(d)).toEqual({ start: null, end: { day: "2026-12-27", time: null }, all_day: false });
    expect(toSchedule(clearEnd(clearStart(draftOf(meeting))))).toEqual(EMPTY_SCHEDULE);
  });
  it("两头都只有日期时按全天存", () => {
    const s = toSchedule(at({ startDay: today, endDay: "2026-12-28" }));
    expect(s.all_day).toBe(true);
    expect(toSchedule(at({ startDay: today })).all_day).toBe(false);
  });
  it("子任务两头要么都有日期，要么都没有", () => {
    const d = at({ startTime: "09:00", endTime: "10:00" });
    expect(toSchedule(d).start?.day).toBeNull();
    const dated = setStartDay(d, today);
    expect([dated.startDay, dated.endDay]).toEqual([today, today]);
    expect(setStartTime(d, "23:30", child).endTime).toBe("23:59");
  });
  it("从日历进来预填一小时", () => {
    expect(presetSchedule("2026-12-27", "14:20")).toEqual(meeting);
    expect(presetSchedule("2026-12-27", "23:10").end).toEqual({ day: "2026-12-28", time: "00:00" });
  });
});

describe("校验", () => {
  it("结束早于或等于开始不能保存", () => {
    expect(scheduleProblem(setEndTime(draftOf(meeting), "15:00", ctx))).toBe("结束要晚于开始");
    expect(scheduleProblem(setEndTime(draftOf(meeting), "15:05", ctx))).toBeNull();
    expect(scheduleProblem(setEndDay(draftOf(meeting), "2026-12-26"))).toBe("结束要晚于开始");
    expect(scheduleProblem(at({ startTime: "09:00", endTime: "08:00" }))).toBe("结束要晚于开始");
  });
  it("全天和只有日期的看日期", () => {
    const d = at({ startDay: "2026-12-27", endDay: "2026-12-26" });
    expect(scheduleProblem(d)).toBe("结束日期不能早于开始日期");
    expect(scheduleProblem({ ...d, allDay: true, startTime: "09:00", endTime: "10:00" })).not.toBeNull();
    expect(scheduleProblem({ ...d, endDay: "2026-12-27", allDay: true, startTime: "10:00", endTime: "09:00" })).toBeNull();
  });
  it("只填一头不检查", () => {
    expect(scheduleProblem(empty)).toBeNull();
    expect(scheduleProblem(at({ endDay: today, endTime: "15:00" }))).toBeNull();
  });
});

describe("显示的字样", () => {
  it("日期胶囊", () => {
    expect(dayPillText(today, today)).toBe("今天 12月26日");
    expect(dayPillText("2026-12-27", today)).toBe("12月27日 周日");
    expect(dayPillText("2027-01-03", today)).toBe("2027/01/03");
  });
  it.each<[string, Partial<ScheduleDraft>]>([
    ["", {}],
    ["20:00", { startDay: today, startTime: "20:00" }],
    ["明天 晚上", { startDay: "2026-12-27", startPeriod: "evening" }],
    ["15:00 前", { endDay: today, endTime: "15:00" }],
    ["明天 15:00 前", { endDay: "2026-12-27", endTime: "15:00" }],
    ["12月30日截止", { endDay: "2026-12-30" }],
    ["15:00–16:00", { startDay: today, startTime: "15:00", endDay: today, endTime: "16:00" }],
    ["今天 23:00–明天 01:00", { startDay: today, startTime: "23:00", endDay: "2026-12-27", endTime: "01:00" }],
    ["全天", { startDay: today, allDay: true }],
    ["今天–12月28日", { startDay: today, endDay: "2026-12-28" }],
    ["2027/01/03", { startDay: "2027-01-03" }],
    ["", { startTime: null, endTime: null, allDay: true }],
  ])("%s", (text, draft) => expect(scheduleText(toSchedule(at(draft)), today)).toBe(text));
  it("提醒", () => {
    const start = toSchedule(at({ startDay: today, startTime: "20:00" }));
    expect(remindText(0, meeting)).toBe("开始时");
    expect(remindText(0, start)).toBe("到点时");
    expect([null, 5, 60, 90, 1440].map((n) => remindText(n, start))).toEqual([
      "不提醒", "提前 5 分钟", "提前 1 小时", "提前 90 分钟", "提前 1 天",
    ]);
    expect(canRemind(start)).toBe(true);
    expect(canRemind(toSchedule(at({ startDay: today, startPeriod: "evening" })))).toBe(false);
    expect(canRemind(toSchedule(at({ endDay: today, endTime: "15:00" })))).toBe(true);
  });
});

describe("特殊日", () => {
  it("下一次", () => {
    expect(nextOccurrence("1974-12-31", "yearly", today)).toBe("2026-12-31");
    expect(nextOccurrence("1974-12-25", "yearly", today)).toBe("2027-12-25");
    expect(nextOccurrence("2024-02-29", "yearly", today)).toBe("2027-02-28");
    expect(nextOccurrence("2026-01-31", "monthly", "2026-02-10")).toBe("2026-02-28");
    expect(nextOccurrence("2026-01-05", "monthly", today)).toBe("2027-01-05");
    expect(nextOccurrence("2026-12-21", "weekly", today)).toBe("2026-12-28");
    expect(nextOccurrence("2026-12-19", "weekly", today)).toBe(today);
  });
  it("还有几天、已经几天", () => {
    const text = (kind: "birthday" | "anniversary" | "countdown", date: string, repeat: "none" | "yearly") => {
      const { before, n } = dayDistance({ kind, date, repeat }, today);
      return n === null ? before : `${before} ${n}`;
    };
    expect(text("birthday", "1974-12-31", "yearly")).toBe("还有 5");
    expect(text("anniversary", "2023-12-27", "yearly")).toBe("已经 1095");
    expect(text("anniversary", "2027-01-01", "yearly")).toBe("还有 6");
    expect(text("countdown", "2027-03-15", "none")).toBe("还有 79");
    expect(text("countdown", "2026-12-20", "none")).toBe("已过 6");
    expect(text("countdown", today, "none")).toBe("就是今天");
    expect(text("birthday", "1974-12-26", "yearly")).toBe("就是今天");
  });
  it("提醒", () => {
    expect(dayRemindText({ days_before: [0, 3], time: "10:00" })).toBe("提前 3 天、当天 10:00");
    expect(dayRemindText({ days_before: [0], time: "09:05" })).toBe("当天 9:05");
    expect(dayRemindText(null)).toBe("不提醒");
    expect(toggleRemindDay({ days_before: [0], time: "08:00" }, 3)).toEqual({ days_before: [3, 0], time: "08:00" });
    expect(toggleRemindDay({ days_before: [0], time: "08:00" }, 0)).toBeNull();
  });
  it("生日和纪念日默认每年，颜色默认暖金", () => {
    expect(defaultDayValue("birthday", today)).toMatchObject({ repeat: "yearly", color: "#C08424" });
    expect(defaultDayValue("anniversary", today).repeat).toBe("yearly");
    expect(defaultDayValue("countdown", today).repeat).toBe("none");
  });
});

describe("颜色", () => {
  it("与设计稿的取色点一致", () => {
    const { h, s, v } = hexToHsv("#E08A5B");
    expect([Math.round(h), Math.round(s * 100), Math.round(v * 100)]).toEqual([21, 59, 88]);
  });
  it.each(["#C08424", "#6A4FBE", "#087F5B", "#000000", "#FFFFFF", "#0000FF"])("%s 来回换算不变", (hex) =>
    expect(hsvToHex(hexToHsv(hex))).toBe(hex));
  it("色值输入", () => {
    expect(normalizeHex(" e08a5b ")).toBe("#E08A5B");
    expect(normalizeHex("#abc")).toBe("#AABBCC");
    expect(normalizeHex("#12")).toBeNull();
  });
});

describe("交给后端的取值", () => {
  it("链接只收网页地址", () => {
    expect(normalizeUrl("example.com/a")).toBe("https://example.com/a");
    expect(normalizeUrl("localhost:3000")).toBe("https://localhost:3000/");
    expect(normalizeUrl("http://a.cn")).toBe("http://a.cn/");
    for (const bad of ["", "随便写写", "两个 词.com", "javascript:alert(1)", "file:///etc"])
      expect(normalizeUrl(bad)).toBeNull();
  });
  it("新建只带填了的字段", () => {
    expect(toCreateParams({ ...EMPTY_TODO, title: "整理书桌" })).toEqual({ title: "整理书桌" });
    expect(toCreateParams({
      ...EMPTY_TODO, title: "开会", schedule: meeting, remind_minutes: 0, tag_id: "tag_1",
      children: [{ id: null, title: "带稿子" }],
    })).toEqual({ title: "开会", schedule: meeting, remindMinutes: 0, tagId: "tag_1", children: [{ title: "带稿子" }] });
  });
  it("编辑只带改了的字段，子任务和附件分开列", () => {
    const before: TodoFormValue = {
      ...EMPTY_TODO, title: "开会", schedule: meeting, tag_id: "tag_1", remind_minutes: 0,
      children: [{ id: "c1", title: "甲" }, { id: "c2", title: "乙" }],
      links: [{ id: "l1", url: "https://a.cn/", title: null }],
    };
    expect(todoChanges(before, structuredClone(before)).patch).toEqual({});
    const changes = todoChanges(before, {
      ...before, tag_id: null, remind_minutes: null,
      children: [{ id: "c1", title: "甲改" }, { id: null, title: "丙" }], links: [],
    });
    expect(changes.patch).toEqual({ tagId: null, remindMinutes: null });
    expect(changes.children).toEqual({ added: ["丙"], renamed: [{ id: "c1", title: "甲改" }], removed: ["c2"] });
    expect(changes.attachments.removed).toEqual(["l1"]);
  });
});
