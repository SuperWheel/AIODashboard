import { describe, expect, it } from "vitest";
import { dueAt } from "../model/schedule";
import { NO_REPEAT, type RepeatRule } from "../model/repeat";
import { eventBlocked, formValue, pickReminders, pickRule, setTime, startDraft, switchType, type DraftSeed, type TodoDraft } from "./draft";
import { clearDue, setDueDay, setDueTime, setEndTime } from "./schedule";
import type { Schedule } from "./types";
import { toCreateParams, todoChanges } from "./value";

const today = "2026-12-26";
const nowTime = "14:20";
const ctx = { today, nowTime };
const event = (day: string, from: string, to: string): Schedule =>
  ({ start: { day, time: from }, end: { day, time: to }, all_day: false });
const start = (seed: Partial<DraftSeed> = {}) => startDraft({ mode: "new", today, nowTime, ...seed });
const turn = (draft: TodoDraft, kind: "todo" | "event") => switchType(draft, kind, today, nowTime);
const daily: RepeatRule = { unit: "daily", interval: 1, weekdays: [] };

describe("打开面板时填好什么", () => {
  it("C1 新建待办什么都不填；新建日程是今天下一个整点起一小时，都不提醒", () => {
    expect(formValue(start())).toMatchObject({ kind: "todo", schedule: { start: null, end: null }, reminders: [] });
    expect(formValue(start({ initial: { kind: "event" } }))).toMatchObject({
      kind: "event", schedule: event(today, "15:00", "16:00"), reminders: [], color: null,
    });
  });
  it("C1 日历预填了日期的，待办和日程都不提醒", () => {
    const presetDate = "2026-12-28";
    expect(formValue(start({ presetDate }))).toMatchObject({ schedule: dueAt(presetDate), reminders: [] });
    expect(formValue(start({ initial: { kind: "event" }, presetDate })).reminders).toEqual([]);
  });
  it("从日历某一天进来，日程从那天开始", () => {
    const value = formValue(start({ initial: { kind: "event", title: "开会" }, presetDate: "2026-12-28" }));
    expect(value).toMatchObject({ title: "开会", schedule: event("2026-12-28", "15:00", "16:00") });
  });
  it("C3 预填了日期又没说提醒的，不提醒；说了的照填", () => {
    const schedule = dueAt("2026-12-28", "15:00");
    expect(start({ initial: { schedule } }).fields.reminders).toEqual([]);
    expect(start({ initial: { schedule, reminders: [15] } }).fields.reminders).toEqual([15]);
    const meeting = { kind: "event" as const, schedule: event(today, "15:00", "16:00"), reminders: [0, 15] };
    expect(formValue(start({ initial: meeting })).reminders).toEqual([0, 15]);
  });
  it("编辑时原样，不自动补提醒", () => {
    const initial = { kind: "todo" as const, title: "交报告", schedule: dueAt(today), reminders: [] };
    expect(formValue(start({ mode: "edit", initial }))).toMatchObject(initial);
  });
  it("子任务只能是待办，可以只有钟点", () => {
    const schedule = { start: null, end: { day: null, time: "10:00" }, all_day: false };
    expect(formValue(start({ mode: "edit", subtask: true, initial: { schedule } }))).toMatchObject({ kind: "todo", schedule });
  });
});

describe("K2.3 切换类型", () => {
  const report = start({ initial: { title: "交报告", schedule: dueAt("2026-12-28", "15:00"), reminders: [15] } });

  it("时间按换算表变，其余带走", () => {
    const changed = turn(report, "event");
    expect(formValue(changed)).toMatchObject({
      kind: "event", title: "交报告", reminders: [15], schedule: event("2026-12-28", "15:00", "16:00"),
    });
    expect(formValue(turn(start({ initial: { schedule: dueAt(today) } }), "event")).schedule).toEqual({
      start: { day: today, time: null }, end: { day: today, time: null }, all_day: true,
    });
    const meeting = start({ initial: { kind: "event", schedule: event(today, "15:00", "16:00") } });
    expect(formValue(turn(meeting, "todo")).schedule).toEqual(dueAt(today, "16:00"));
  });

  it("切过去没动时间就切回来，原来的时间还在；动过时间的按换算表算", () => {
    expect(formValue(turn(turn(report, "event"), "todo"))).toEqual(formValue(report));
    const changed = turn(report, "event");
    const longer = setTime(changed, setEndTime(changed.time, "17:00", ctx));
    expect(formValue(turn(longer, "todo")).schedule).toEqual(dueAt("2026-12-28", "17:00"));
  });

  it("存过以后再切回待办，到期是结束的时间", () => {
    const saved = formValue(turn(report, "event"));
    const again = turn(start({ mode: "edit", initial: saved }), "todo");
    expect(formValue(again).schedule).toEqual(dueAt("2026-12-28", "16:00"));
  });

  it("C2 没有到期时间的切过去预填一小时，不提醒；切回来又都没有，选过的提醒再切过去还在", () => {
    const changed = turn(start(), "event");
    expect(formValue(changed)).toMatchObject({ schedule: event(today, "15:00", "16:00"), reminders: [] });
    const back = turn(changed, "todo");
    expect(formValue(back)).toEqual(formValue(start()));
    const picked = pickReminders(changed, [15]);
    expect(formValue(turn(turn(picked, "todo"), "event")).reminders).toEqual([15]);
  });

  it("C2 编辑没有到期时间的待办，切成日程也不提醒", () => {
    const undated = start({ mode: "edit", initial: { title: "交报告" } });
    expect(formValue(turn(undated, "event")).reminders).toEqual([]);
  });

  it("子任务和颜色切回来还在，但不会存到另一种类型上", () => {
    const base = start({ initial: { title: "交报告", children: [{ id: null, title: "核对" }] } });
    const changed = turn(base, "event");
    expect(formValue(changed).children).toEqual([]);
    expect(toCreateParams(formValue(changed))).not.toHaveProperty("children");
    expect(formValue(turn(changed, "todo")).children).toEqual([{ id: null, title: "核对" }]);

    const green = { ...changed, fields: { ...changed.fields, color: "#087F5B" } };
    expect(formValue(turn(green, "todo")).color).toBeNull();
    expect(formValue(turn(turn(green, "todo"), "event")).color).toBe("#087F5B");
  });

  it("编辑时换类型，保存带上类型和时间", () => {
    const before = formValue(start({ mode: "edit", initial: { title: "交报告", schedule: dueAt("2026-12-28", "15:00"), reminders: [0] } }));
    const after = formValue(turn(start({ mode: "edit", initial: before }), "event"));
    expect(todoChanges(before, after).patch).toEqual({ kind: "event", schedule: event("2026-12-28", "15:00", "16:00") });
  });
});

describe("K2.4 到期、提醒和重复的联动", () => {
  const dated = (draft: TodoDraft) => setTime(draft, setDueDay(draft.time, "2026-12-28"));

  it("C1 C2 填上到期日期不选提醒；清掉时选过的提醒和重复都清空，再填也不回来", () => {
    expect(dated(start()).fields.reminders).toEqual([]);
    const filled = pickReminders(dated(start()), [15]);
    const cleared = setTime(pickRule(filled, daily, today), clearDue(filled.time));
    expect(cleared.fields).toMatchObject({ reminders: [], repeat: NO_REPEAT });
    expect(dated(cleared).fields.reminders).toEqual([]);
  });
  it("C1 只选钟点时日期补成今天，不选提醒", () => {
    const draft = start();
    const filled = setTime(draft, setDueTime(draft.time, "15:00", ctx));
    expect(formValue(filled)).toMatchObject({ schedule: dueAt(today, "15:00"), reminders: [] });
  });
  it("C2 取消过提醒的，换个日期、清掉再填都不补；选过的换日期还在", () => {
    const none = pickReminders(dated(start()), []);
    expect(setTime(none, setDueDay(none.time, "2026-12-30")).fields.reminders).toEqual([]);
    const cleared = setTime(none, clearDue(none.time));
    expect(dated(cleared).fields.reminders).toEqual([]);
    const picked = pickReminders(dated(start()), [15]);
    expect(setTime(picked, setDueDay(picked.time, "2026-12-30")).fields.reminders).toEqual([15]);
  });
  it("C1 没有到期时间时选重复，日期填成今天，不选提醒", () => {
    expect(formValue(pickRule(start(), daily, today))).toMatchObject({ repeat: daily, schedule: dueAt(today), reminders: [] });
    expect(formValue(pickRule(start(), NO_REPEAT, today)).schedule.end).toBeNull();
  });
});

describe("K2.5 有子任务的待办不能改成日程", () => {
  const child = { id: "c1", title: "核对" };
  it("编辑时说明原因；还没存的子任务和正在写的都算", () => {
    const draft = (children: (typeof child)[]) => start({ mode: "edit", initial: { children } });
    const reason = "先处理子任务，才能改成日程";
    expect(eventBlocked("edit", [child], draft([child]), "")).toBe(reason);
    // 在面板里删了但还没保存，后端那边子任务还在
    expect(eventBlocked("edit", [child], draft([]), "")).toBe(reason);
    expect(eventBlocked("edit", [], draft([]), "买票")).toBe(reason);
    expect(eventBlocked("edit", [], draft([]), " ")).toBeNull();
  });
  it("新建时也一样；空标题的不算，删掉以后就能切", () => {
    const blocked = (children: { id: null; title: string }[], pending = "") =>
      eventBlocked("new", [], start({ initial: { children } }), pending);
    expect(blocked([{ id: null, title: "核对" }])).toBe("先处理子任务，才能改成日程");
    expect(blocked([], "核对")).toBe("先处理子任务，才能改成日程");
    expect(blocked([{ id: null, title: " " }])).toBeNull();
    expect(blocked([])).toBeNull();
    // 预填带来的子任务还没存过，删掉就行
    expect(eventBlocked("new", [child], start(), "")).toBeNull();
  });
});

describe("闹钟提醒", () => {
  const due = start({ initial: { title: "交表", schedule: dueAt("2026-12-28", "15:00"), reminders: [15] } });
  it("默认不响；打开后新建和编辑都交出去", () => {
    expect(formValue(due).remind_alarm).toBe(false);
    expect(toCreateParams(formValue(due))).not.toHaveProperty("remindAlarm");
    const on = formValue(pickReminders(due, [15], true));
    expect(toCreateParams(on).remindAlarm).toBe(true);
    expect(todoChanges(formValue(due), on).patch).toEqual({ remindAlarm: true });
    expect(todoChanges(on, formValue(due)).patch).toEqual({ remindAlarm: false });
  });
  it("C6 提醒去掉后保存：新建不带提醒和闹钟，编辑传空的并关掉闹钟，没动提醒的不传", () => {
    const on = pickReminders(due, [15], true);
    const none = formValue(pickReminders(on, [], false));
    expect(toCreateParams(none)).toEqual({ kind: "todo", title: "交表", schedule: dueAt("2026-12-28", "15:00") });
    expect(todoChanges(formValue(on), none).patch).toEqual({ reminders: [], remindAlarm: false });
    expect(todoChanges(formValue(on), { ...formValue(on), title: "交表格" }).patch).toEqual({ title: "交表格" });
  });
  it("提醒去掉、日期去掉都不再响；再填回日期也不会自己打开", () => {
    const on = pickReminders(due, [15], true);
    expect(formValue(pickReminders(on, [], true)).remind_alarm).toBe(false);
    const cleared = setTime(on, clearDue(on.time));
    expect(formValue(cleared).remind_alarm).toBe(false);
    expect(formValue(setTime(cleared, setDueDay(cleared.time, "2026-12-29"))).remind_alarm).toBe(false);
  });
});
