import { describe, expect, it } from "vitest";
import { createDemoSource } from "./demo";
import { CALENDAR_EXTRAS, DEMO_TODAY } from "./demoCalendar";
import type { CreateTodoParams, Schedule, TodoView } from "./types";

const today = "2026-12-29";
const at = (day: string, time: string) => () => new Date(`${day}T${time}:00`);
const source = (time = "10:00", day = today) => createDemoSource(day, [], at(day, time));

const due = (day: string, time: string | null = null): Schedule => ({ start: null, end: { day, time }, all_day: false });
const span = (from: string, to: string): Schedule => {
  const side = (text: string) => ({ day: text.slice(0, 10), time: text.slice(11) || null });
  return { start: side(from), end: side(to), all_day: from.length === 10 };
};
const titles = (list: TodoView[]) => list.map((t) => t.title);

/** 今天、明天、没有日期三处里，这条出现在哪一组 */
async function placeOf(from: ReturnType<typeof source>, id: string): Promise<string> {
  for (const day of [today, "2026-12-30"]) {
    const agenda = await from.dayAgenda(day);
    for (const group of ["planned", "carried", "completed_earlier"] as const) {
      if (agenda[group].some((t) => t.id === id)) return `${day} ${group}`;
    }
  }
  return (await from.undated()).some((t) => t.id === id) ? "undated" : "nowhere";
}

describe("示例数据源的逾期，与 core 同一张表（spec ADDED-4）", () => {
  it.each([
    ["没有", undefined, false, false, 0, "undated"],
    ["只有今天", due(today), false, false, 0, `${today} planned`],
    ["只有昨天", due("2026-12-28"), false, true, 1, `${today} carried`],
    ["今天 10:00", due(today, "10:00"), false, false, 0, `${today} planned`],
    ["今天 09:59", due(today, "09:59"), false, true, 0, `${today} planned`],
    ["昨天 23:59", due("2026-12-28", "23:59"), false, true, 1, `${today} carried`],
    ["明天 09:00", due("2026-12-30", "09:00"), false, false, 0, "2026-12-30 planned"],
    ["今天 09:00，已完成", due(today, "09:00"), true, false, 0, `${today} planned`],
  ])("到期 %s", async (_, schedule, done, is_overdue, overdue_days, place) => {
    const demo = source();
    const { id } = await demo.create({ title: "x", schedule });
    if (done) await demo.setDone(id, true);
    expect(await demo.show(id)).toMatchObject({ kind: "todo", is_overdue, overdue_days, event_state: null });
    expect(await placeOf(demo, id)).toBe(place);
  });

  it("只有日期的过了零点才逾期", async () => {
    for (const [day, time, days] of [[today, "23:59", 0], ["2026-12-30", "00:00", 1]] as const) {
      const demo = source(time, day);
      const { id } = await demo.create({ title: "x", schedule: due(today) });
      expect(await demo.show(id)).toMatchObject({ is_overdue: days > 0, overdue_days: days });
    }
  });
});

describe("示例数据源的日程状态，与 core 同一张表（spec ADDED-6）", () => {
  it.each([
    [span(`${today}T10:00`, `${today}T11:00`), "ongoing", [today]],
    [span(`${today}T09:00`, `${today}T10:00`), "ended", [today]],
    [span(`${today}T10:01`, `${today}T11:00`), "upcoming", [today]],
    [span("2026-12-28T23:00", `${today}T01:00`), "ended", ["2026-12-28", today]],
    [span(today, today), "ongoing", [today]],
    [span("2026-12-28", "2026-12-28"), "ended", ["2026-12-28"]],
    [span("2026-12-28", "2026-12-30"), "ongoing", ["2026-12-28", today, "2026-12-30"]],
  ])("%j → %s", async (schedule, event_state, days) => {
    const demo = source();
    const { id, kind } = await demo.create({ title: "x", schedule });
    expect(kind).toBe("event");
    expect(await demo.show(id)).toMatchObject({ event_state, status: "open", is_overdue: false, overdue_days: 0 });
    const week = await demo.calendar("2026-12-26", "2026-12-31");
    expect(week.filter((d) => d.planned.some((t) => t.id === id)).map((d) => d.day)).toEqual(days);
    expect(week.flatMap((d) => [...d.carried, ...d.completed_earlier]).filter((t) => t.id === id)).toEqual([]);
  });

  it("过了时间不用写数据，状态自己变", async () => {
    let time = "14:59";
    const demo = createDemoSource(today, [], () => new Date(`${today}T${time}:00`));
    const { id } = await demo.create({ title: "周会", schedule: span(`${today}T15:00`, `${today}T16:00`) });
    const states: unknown[] = [];
    for (time of ["14:59", "15:00", "15:59", "16:00"]) states.push((await demo.show(id)).event_state);
    expect(states).toEqual(["upcoming", "ongoing", "ongoing", "ended"]);
  });

  it("已结束的日程算进当天的完成数，日程排在待办前面，全天的最前", async () => {
    const demo = source();
    const before = await demo.dayAgenda(today);
    await demo.createBatch([
      { title: "交报告", schedule: due(today, "08:00") },
      { title: "午会", schedule: span(`${today}T12:00`, `${today}T13:00`) },
      { title: "早会", schedule: span(`${today}T09:00`, `${today}T09:30`) },
      { title: "夜班", schedule: span("2026-12-28T22:00", `${today}T11:00`) },
      { title: "校庆", schedule: span(today, today) },
    ]);
    const agenda = await demo.dayAgenda(today);
    // 跨天的从第二天起按全天排，同样是全天的按创建先后
    expect(titles(agenda.planned).slice(0, 4)).toEqual(["夜班", "校庆", "早会", "午会"]);
    expect(agenda.total_count - before.total_count).toBe(5);
    expect(agenda.done_count - before.done_count).toBe(1);
  });
});

describe("示例数据源的写入规则", () => {
  const fails = (run: Promise<unknown>) => expect(run).rejects.toThrow();
  const event = (more: Partial<CreateTodoParams> = {}): CreateTodoParams =>
    ({ title: "周会", schedule: span(`${today}T15:00`, `${today}T16:00`), ...more });

  it("没给类型时按时间推断；只填了开始的当作到期", async () => {
    const demo = source();
    const kindOf = async (params: Partial<CreateTodoParams>) => (await demo.create({ title: "x", ...params })).kind;
    expect(await kindOf({})).toBe("todo");
    expect(await kindOf(event())).toBe("event");
    expect(await kindOf(event({ children: [{ title: "带稿子" }] }))).toBe("todo");
    const old = { start: { day: today, time: "20:00" }, end: null, all_day: false };
    expect((await demo.create({ title: "x", schedule: old })).schedule).toEqual(due(today, "20:00"));
    await fails(demo.create({ ...event(), kind: "todo" }));
  });

  it("日程只给开始时补上结束，不能没有时间，不能有子任务，不能打勾", async () => {
    const demo = source();
    const startOnly = (day: string, time: string | null): Schedule => ({ start: { day, time }, end: null, all_day: !time });
    const make = async (schedule: Schedule) => (await demo.create({ title: "x", kind: "event", schedule })).schedule.end;
    expect(await make(startOnly(today, "23:30"))).toEqual({ day: "2026-12-30", time: "00:30" });
    expect(await make(startOnly(today, null))).toEqual({ day: today, time: null });
    await fails(demo.create({ title: "x", kind: "event" }));
    await fails(demo.create({ title: "x", kind: "event", schedule: span(`${today}T15:00`, `${today}T15:00`) }));
    await fails(demo.create(event({ kind: "event", children: [{ title: "a" }] })));
    const { id } = await demo.create(event());
    await fails(demo.create({ title: "a", parentId: id }));
    await fails(demo.setDone(id, true));
    expect(await demo.show(id)).toMatchObject({ status: "open", completed_at: null });
  });

  it("颜色默认湖蓝，待办没有颜色；换成待办再换回来颜色和完成状态都还在", async () => {
    const demo = source();
    expect((await demo.create(event())).color).toBe("#4C97D8");
    expect((await demo.create({ title: "x" })).color).toBeNull();
    await fails(demo.create({ title: "x", color: "#087F5B" }));
    const { id } = await demo.create(event({ color: "#087f5b" }));
    expect(await demo.edit(id, { kind: "todo" })).toMatchObject({ kind: "todo", color: null, schedule: due(today, "16:00") });
    await demo.setDone(id, true);
    expect(await demo.edit(id, { kind: "event" })).toMatchObject({ kind: "event", color: "#087F5B", status: "open" });
    expect((await demo.edit(id, { kind: "todo" })).status).toBe("done");
  });

  it("换类型要有时间；有子任务的待办不能改成日程", async () => {
    const demo = source();
    const { id } = await demo.create({ title: "x" });
    await fails(demo.edit(id, { kind: "event" }));
    expect((await demo.edit(id, { kind: "event", schedule: span(today, today) })).schedule.all_day).toBe(true);
    const parent = await demo.create({ title: "p", schedule: due(today), children: [{ title: "c" }] });
    await fails(demo.edit(parent.id, { kind: "event" }));
  });

  it("提醒去重排好；C7 没写就不提醒；时刻一一对应", async () => {
    const demo = source();
    const { id, reminders } = await demo.create({ title: "x", schedule: due("2026-12-30", "15:00"), reminders: [1440, 15, 15, 0] });
    expect(reminders).toEqual([0, 15, 1440]);
    expect((await demo.show(id)).remind_times).toEqual(["2026-12-30T15:00", "2026-12-30T14:45", "2026-12-29T15:00"]);
    await demo.setDone(id, true);
    expect(await demo.show(id)).toMatchObject({ remind_times: [], reminders });
    expect((await demo.create({ title: "x", schedule: due(today) })).reminders).toEqual([]);
    expect((await demo.create({ title: "x", schedule: span(`${today}T15:00`, `${today}T16:00`) })).reminders).toEqual([]);
    expect((await demo.create({ title: "x", schedule: due(today), reminders: [] })).reminders).toEqual([]);
    expect((await demo.create({ title: "x" })).reminders).toEqual([]);
    for (const bad of [[0, 1, 2, 3, 4, 5], [-1], [1.5], [527041]]) await fails(demo.create({ title: "x", reminders: bad }));
    expect((await demo.create({ title: "x", reminders: [527040] })).reminders).toEqual([527040]);
  });

  it("C7 只开闹钟没写提醒的，有日期按准时；没日期、明确不提醒的闹钟也不开；清空提醒一起关", async () => {
    const demo = source();
    const make = async (params: Partial<CreateTodoParams>) => {
      const { id, reminders, remind_alarm } = await demo.create({ title: "x", remindAlarm: true, ...params });
      return { id, saved: [reminders, remind_alarm] };
    };
    const on = await make({ schedule: due(today) });
    expect(on.saved).toEqual([[0], true]);
    expect((await make({})).saved).toEqual([[], false]);
    expect((await make({ schedule: due(today), reminders: [] })).saved).toEqual([[], false]);
    expect(await demo.edit(on.id, { title: "y" })).toMatchObject({ reminders: [0], remind_alarm: true });
    expect(await demo.edit(on.id, { reminders: [] })).toMatchObject({ reminders: [], remind_alarm: false });
  });

  it("改期：待办挪到期日，日程整体平移", async () => {
    const demo = source();
    const todo = await demo.create({ title: "x", schedule: due(today, "15:00") });
    const undated = await demo.create({ title: "x" });
    const trip = await demo.create({ title: "x", schedule: span("2026-12-28T23:00", `${today}T01:00`) });
    expect((await demo.move(todo.id, "2026-12-31")).schedule).toEqual(due("2026-12-31", "15:00"));
    expect((await demo.move(undated.id, "2026-12-31")).schedule).toEqual(due("2026-12-31"));
    expect((await demo.move(trip.id, "2026-12-30")).schedule).toEqual(span("2026-12-30T23:00", "2026-12-31T01:00"));
  });
});

it("日历的示例里有进行中、已结束、全天和带颜色的日程", async () => {
  const demo = createDemoSource(DEMO_TODAY, CALENDAR_EXTRAS, at(DEMO_TODAY, "15:00"));
  const { planned } = await demo.dayAgenda(DEMO_TODAY);
  const events = planned.filter((t) => t.kind === "event");
  expect(new Set(events.map((t) => t.event_state))).toEqual(new Set(["ongoing", "ended", "upcoming"]));
  expect(events[0].schedule.all_day).toBe(true);
  expect(new Set(events.map((t) => t.color)).size).toBeGreaterThan(1);
});

it("热力图的连续天数：今天还没做不算断，前面的空白日才断", async () => {
  const { days, streak_days } = await createDemoSource(DEMO_TODAY).heatmap(21);
  const back = [...days].reverse();
  const gap = back.findIndex((d, i) => i > 0 && d.done_count === 0);
  expect(streak_days).toBe(back.slice(0, gap).filter((d) => d.done_count > 0).length);
  expect(streak_days).toBeGreaterThan(0);
});
