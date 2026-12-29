import { describe, expect, it } from "vitest";
import type { TodoRepeat } from "../api/types";
import { NO_REPEAT, repeatText, type RepeatRule } from "../model/repeat";
import {
  firstRepeatDay, movedText, pickedWeekdays, pickRepeat, presetHint, presetOf, PRESETS, repeatAfter, repeatNote, repeatProblem,
  repeatSentence, setUnit, stepInterval, toggleWeekday,
} from "./repeat";
import { dueAt } from "../model/schedule";
import { clearDue, clearEnd, clearStart, draftOf, EMPTY_SCHEDULE, setDueDay, setStartDay, type ScheduleDraft } from "./schedule";
import type { TodoFormValue } from "./types";
import { EMPTY_TODO, toCreateParams, todoChanges } from "./value";

const today = "2026-12-28";
const sunday = "2026-12-27";
const empty = draftOf(EMPTY_SCHEDULE);
const span = (startDay: string, endDay: string): ScheduleDraft =>
  ({ ...empty, kind: "event", startDay, endDay, allDay: true });
const rule = (unit: TodoRepeat, interval = 1, weekdays: number[] = []): RepeatRule => ({ unit, interval, weekdays });
const workdays = rule("weekly", 1, [1, 2, 3, 4, 5]);

describe("重复和日期的联动", () => {
  it("没有日期时选重复，到期自动填今天", () => {
    expect(pickRepeat(empty, rule("weekly"), today)).toEqual({ ...empty, endDay: today });
    expect(pickRepeat(empty, NO_REPEAT, today)).toEqual(empty);
  });

  it("已有日期的不动", () => {
    const deadline = { ...empty, endDay: "2026-12-30" };
    expect(pickRepeat(deadline, rule("monthly"), today)).toEqual(deadline);
  });

  it("日期都清掉才回到不重复", () => {
    expect(repeatAfter(clearDue({ ...empty, endDay: today }), workdays)).toBe(NO_REPEAT);
    const both = span(today, today);
    expect(repeatAfter(clearStart(both), workdays)).toBe(workdays);
    expect(repeatAfter(clearEnd(clearStart(both)), workdays)).toBe(NO_REPEAT);
  });
});

describe("预设列表", () => {
  it("认出当前规则是哪一项，其余是自定义", () => {
    expect(PRESETS.map((p) => presetOf(p.rule))).toEqual(PRESETS.map((p) => p.key));
    expect(PRESETS.map((p) => repeatText(p.rule))).toEqual(["不重复", "每天", "工作日", "每周", "每月", "每年"]);
    for (const custom of [rule("daily", 2), rule("weekly", 1, [3, 7]), rule("weekly", 2, [1, 2, 3, 4, 5])])
      expect(presetOf(custom)).toBeNull();
  });

  it("右边按开始日期写含义，没有日期时只写工作日", () => {
    const hints = (day: string | null) => PRESETS.map((p) => presetHint(p.key, day));
    expect(hints(sunday)).toEqual(["", "", "周一至周五", "周日", "27 日", "12月27日"]);
    expect(hints(null)).toEqual(["", "", "周一至周五", "", "", ""]);
  });
});

describe("自定义", () => {
  it("间隔停在 1 和 99", () => {
    expect(stepInterval(rule("daily"), -1).interval).toBe(1);
    expect(stepInterval(rule("daily"), 1).interval).toBe(2);
    expect(stepInterval(rule("daily", 99), 1).interval).toBe(99);
  });

  it("换单位时间隔留着，周几不留", () => {
    expect(setUnit(rule("weekly", 2, [3, 7]), "monthly")).toEqual(rule("monthly", 2));
    const same = rule("weekly", 2, [3, 7]);
    expect(setUnit(same, "weekly")).toBe(same);
  });

  it("从开始日期的周几加起，按周一到周日排", () => {
    expect(pickedWeekdays(rule("weekly"), sunday)).toEqual([7]);
    expect(toggleWeekday(rule("weekly", 2), 3, sunday)).toEqual(rule("weekly", 2, [3, 7]));
    expect(toggleWeekday(rule("weekly", 2, [3, 7]), 5, sunday).weekdays).toEqual([3, 5, 7]);
  });

  it("至少留一个；只剩开始日期的周几时跟着日期走", () => {
    const only = rule("weekly", 2);
    expect(toggleWeekday(only, 7, sunday)).toBe(only);
    expect(toggleWeekday(rule("weekly", 2, [3, 7]), 3, sunday).weekdays).toEqual([]);
    expect(toggleWeekday(rule("weekly", 2, [3, 7]), 7, sunday).weekdays).toEqual([3]);
  });

  it("第一次是不早于开始日期的选中的周几", () => {
    expect(firstRepeatDay(rule("weekly", 2, [3, 7]), sunday)).toBe(sunday);
    expect(firstRepeatDay(workdays, sunday)).toBe("2026-12-28");
    expect(firstRepeatDay(rule("weekly", 2, [3]), sunday)).toBe("2026-12-30");
    expect(firstRepeatDay(rule("weekly", 1, [1, 5]), "2026-12-30")).toBe("2027-01-01");
    expect(movedText(workdays, sunday, today)).toBe("第一次是 12月28日 周一");
    expect(movedText(rule("weekly", 1, [1, 5]), "2026-12-30", today)).toBe("第一次是 2027年1月1日 周五");
    expect(movedText(workdays, today, today)).toBeNull();
    expect(movedText(workdays, null, today)).toBeNull();
  });

  it("说明的句子", () => {
    const say = (r: RepeatRule) => repeatSentence(r, sunday, today);
    expect(say(rule("weekly", 2, [3, 7]))).toBe("每 2 周的周三、周日重复，第一次是 12月27日");
    expect(say(rule("weekly"))).toBe("每周的周日重复，第一次是 12月27日");
    expect(say(workdays)).toBe("每周的周一至周五重复，第一次是 12月28日");
    expect(say(rule("daily", 3))).toBe("每 3 天重复，第一次是 12月27日");
    expect(say(rule("monthly", 2))).toBe("每 2 个月的 27 日重复，第一次是 12月27日");
    expect(say(rule("yearly"))).toBe("每年的 12月27日重复，第一次是 12月27日");
  });
});

describe("抽屉最下面的说明", () => {
  const start = span(sunday, sunday);
  const say = (d: ScheduleDraft) => PRESETS.map((p) => repeatNote(p.rule, d, today));

  it("每周、每月、每年跟着日期走，其余写第一次是哪天", () => {
    expect(say(start)).toEqual([
      "只有这一次，不重复",
      "每天重复，第一次是 12月27日",
      "每周的周一至周五重复，第一次是 12月28日",
      "每周日重复，跟着开始日期走",
      "每月 27 日重复，跟着开始日期走",
      "每年 12月27日重复，跟着开始日期走",
    ]);
    expect(repeatNote(rule("weekly", 2, [3, 7]), start, today)).toBe(repeatSentence(rule("weekly", 2, [3, 7]), sunday, today));
  });

  it("待办跟着到期日期走，没有日期时写会填成今天", () => {
    expect(say({ ...empty, endDay: sunday })[3]).toBe("每周日重复，跟着到期日期走");
    expect(say(empty)[4]).toBe("每月 28 日重复，到期日期会填成今天");
    expect(say(empty)[1]).toBe("每天重复，第一次是 12月28日");
  });
});

describe("一次的长度要短于间隔", () => {
  it.each([
    ["每天", rule("daily"), "2026-12-28", "每天重复的安排不能跨到第二天"],
    ["每周", rule("weekly"), "2027-01-03", "每周重复的安排最长 7 天"],
    ["每月", rule("monthly"), "2027-01-24", "每月重复的安排最长 28 天"],
    ["每年", rule("yearly"), "2027-12-27", "每年重复的安排最长 365 天"],
    ["每 2 天", rule("daily", 2), "2026-12-29", "每 2 天重复的安排最长 2 天"],
    ["每 2 周", rule("weekly", 2), "2027-01-10", "每 2 周重复的安排最长 14 天"],
    ["工作日", workdays, "2026-12-28", "工作日重复的安排不能跨到第二天"],
    ["周一、周四", rule("weekly", 1, [1, 4]), "2026-12-30", "每周 · 周一、周四重复的安排最长 3 天"],
  ])("%s", (_, r, fits, reason) => {
    expect(repeatProblem(span(today, fits), r)).toBeNull();
    expect(repeatProblem(setStartDay(span(today, fits), "2026-12-21"), r)).toBeNull();
    const later = new Date(`${fits}T00:00:00Z`);
    later.setUTCDate(later.getUTCDate() + 1);
    expect(repeatProblem(span(today, later.toISOString().slice(0, 10)), r)).toBe(reason);
  });

  it("不重复的日程、待办都没有限制", () => {
    expect(repeatProblem(span(today, "2027-12-28"), NO_REPEAT)).toBeNull();
    expect(repeatProblem(setDueDay(empty, today), rule("daily"))).toBeNull();
  });
});

describe("保存参数", () => {
  const weekly: TodoFormValue = {
    ...EMPTY_TODO, title: "组会", repeat: rule("weekly"),
    schedule: dueAt(today, "09:00"),
  };

  it("新建时重复才带上，默认的间隔和周几不带", () => {
    expect(toCreateParams(weekly)).toMatchObject({ repeat: "weekly" });
    expect(toCreateParams(weekly)).not.toHaveProperty("repeatInterval");
    expect(toCreateParams({ ...weekly, repeat: rule("weekly", 2, [1, 3]) }))
      .toMatchObject({ repeat: "weekly", repeatInterval: 2, repeatWeekdays: [1, 3] });
    expect(toCreateParams({ ...weekly, repeat: NO_REPEAT })).not.toHaveProperty("repeat");
  });

  it("编辑时有变化才传，整个规则一起传，改成不重复也要传", () => {
    expect(todoChanges(weekly, { ...weekly, title: "周会", repeat: rule("weekly") }).patch).toEqual({ title: "周会" });
    expect(todoChanges(weekly, { ...weekly, repeat: workdays }).patch)
      .toEqual({ repeat: "weekly", repeatWeekdays: [1, 2, 3, 4, 5] });
    expect(todoChanges({ ...weekly, repeat: rule("weekly", 2) }, weekly).patch).toEqual({ repeat: "weekly" });
    expect(todoChanges(weekly, { ...weekly, repeat: NO_REPEAT }).patch).toEqual({ repeat: "none" });
  });
});
