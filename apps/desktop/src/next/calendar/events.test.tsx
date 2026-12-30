import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { createDemoSource } from "../api/demo";
import type { CreateTodoParams, EventState } from "../api/types";
import { daysOn } from "../days/schedule";
import { deleteQuestion } from "../model/deletion";
import { openOnTap } from "../home/eventTap";
import { minuteOf, msToNextMinute } from "../model/day";
import { dueAt } from "../model/schedule";
import type { TaskItem } from "../model/types";
import { eventsByDay, upcomingEvents } from "../system/events";
import { staleText } from "../system/feed";
import { sampleEvents } from "../system/sample";
import type { SystemEvent } from "../system/types";
import { calendarPages } from "./dates";
import DayCell from "./DayCell";
import { DayList, UpcomingList, type RowActions } from "./DayList";
import DayPopover from "./DayPopover";
import MonthCard from "./MonthCard";
import { createCalendarSource } from "./source";
import { createSystemLines, systemLines } from "./systemLines";
import type { CalendarDay, SystemLine } from "./types";

vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return { ...react, useLayoutEffect: react.useEffect };
});

const today = "2026-12-29";
const noop = () => {};
const at = (from: string, to: string, day = today): CreateTodoParams["schedule"] => ({
  start: { day, time: from }, end: { day, time: to }, all_day: false,
});
/** 固定在 12-29 10:00，只放自己给的几条 */
async function calendar(items: CreateTodoParams[], done: string[] = []) {
  const todo = createDemoSource(today, [], () => new Date(2026, 11, 29, 10));
  const { planned, carried, completed_earlier } = await todo.dayAgenda(today);
  await todo.setDeletedMany([...planned, ...carried, ...completed_earlier].map((t) => t.id), true);
  const made = await todo.createBatch(items);
  for (const { id, title } of made) if (done.includes(title)) await todo.setDone(id, true);
  return createCalendarSource(todo);
}
const mixed: CreateTodoParams[] = [
  { title: "交报告", schedule: dueAt(today, "20:00") },
  { title: "交表", schedule: dueAt(today, "09:00") },
  { title: "跑步", schedule: dueAt(today) },
  { title: "周会", schedule: at("15:00", "16:00") },
  { title: "站会", schedule: at("08:30", "08:45"), color: "#C08424" },
  { title: "校庆", schedule: { start: { day: today, time: null }, end: { day: today, time: null }, all_day: true } },
];

const actions: RowActions = {
  onToggleDone: noop, onOpenDetail: noop, onOpenSpecial: noop, onOpenEvent: noop, onOpenSystem: noop, now: new Date("2026-12-29T10:00:00"), swipeOpenId: null,
  swipe: { onOpenChange: noop, onRequestDelete: noop },
};
const specials = daysOn([{
  id: "s", name: "在一起", kind: "anniversary", date: "2023-12-29", repeat: "yearly", note: null, color: "#C4588F", reminders: [],
  source: "aiolist", source_readonly: false,
}], today, today);
const titlesIn = (html: string, titles: string[]) =>
  [...titles].sort((a, b) => html.indexOf(`>${a}<`) - html.indexOf(`>${b}<`));

describe("K4.3 某天的清单", () => {
  it("日程在前、待办在后，已结束的日程留在原位，做完的待办最后", async () => {
    const { tasks } = await (await calendar(mixed, ["跑步"])).plan(today);
    expect(tasks.map((t) => t.title)).toEqual(["校庆", "站会", "周会", "交表", "交报告", "跑步"]);
  });

  it("徽标：已结束的日程算已做，特殊日不计；只有待办能打勾", async () => {
    const plan = await (await calendar(mixed, ["跑步"])).plan(today);
    const html = renderToStaticMarkup(
      <DayList day={today} direction={0} today={today} state={{ plan, failed: false }} specials={specials}
        actions={actions} onAdd={noop} onRetry={noop} />,
    );
    expect(html).toContain('aria-label="已完成 2 件，共 6 件"');
    expect(html.match(/role="checkbox"/g)).toHaveLength(3);
    expect(html.match(/aria-label="日程"/g)).toHaveLength(3);
    const order = ["在一起 3 周年", "校庆", "站会", "周会", "交表"];
    expect(titlesIn(html, order)).toEqual(order);
    expect(html).toContain("已逾期");
  });

  it("点开日程是编辑面板；待办点一下没有反应", async () => {
    const onOpenEvent = vi.fn();
    const { tasks } = await (await calendar(mixed)).plan(today);
    const row = (title: string) => tasks.find((t) => t.title === title)!;
    openOnTap(row("周会"), onOpenEvent)?.();
    expect(onOpenEvent).toHaveBeenCalledWith(row("周会").id);
    expect(openOnTap(row("交报告"), onOpenEvent)).toBeUndefined();
    // 没给入口时点了不打开
    expect(openOnTap(row("周会"))).toBeUndefined();
  });

  it("「接下来」不列已结束的日程", async () => {
    const source = await calendar(mixed);
    expect((await source.upcoming(today, today)).map((t) => t.title)).not.toContain("站会");
  });

  it("左滑删除日程时问的是日程", async () => {
    const { tasks } = await (await calendar(mixed)).plan(today);
    const question = (title: string) => deleteQuestion([tasks.find((t) => t.title === title)!]);
    expect(question("周会")).toBe("删除这条日程？");
    expect(question("交报告")).toBe("删除这条待办？");
  });
});

describe("K4.3 整月展开时点开的小卡片", () => {
  const event = (state: EventState): TaskItem => ({
    id: "e", title: "站会", notes: "", done: false, event: { state, color: "#C08424" },
    schedule: at("08:30", "08:45")!, completedDay: null, tag: null, overdueDays: 0, linkCount: 0, imageCount: 0,
    createdAt: "", children: [],
  });
  const popover = (tasks: TaskItem[]) => renderToStaticMarkup(
    <DayPopover day={today} today={today} state={{ plan: { day: today, tasks }, failed: false }} specials={[]}
      anchor={{} as HTMLElement} onClose={noop} onToggleDone={noop} onOpenDetail={noop} onOpenSpecial={noop} onOpenEvent={noop}
      onOpenSystem={noop} now={new Date("2026-12-29T10:00:00")} />,
  );

  it("日程用图标，没有勾选框，写出状态", () => {
    const html = popover([event("ended")]);
    expect(html).toMatch(/aria-label="日程"[^>]*style="color:#C08424"[^>]*><svg[^>]*width="18"/);
    expect(html).not.toContain('role="checkbox"');
    expect(html).toContain("08:30–08:45 · 已结束");
    expect(html).toContain("opacity:0.6");
    expect(popover([event("upcoming")])).not.toContain("opacity:0.6");
  });

  it("今天过了钟点的待办写「已逾期」", () => {
    const { event: _, ...plain } = event("ended");
    expect(popover([{ ...plain, schedule: dueAt(today, "09:00"), overdue: true }])).toContain("已逾期");
  });
});

describe("K4.4 日历格子", () => {
  const cell = (info: CalendarDay, more: Partial<ComponentProps<typeof DayCell>> = {}) => renderToStaticMarkup(
    <DayCell day={info.day} info={info} inMonth isToday={false} selected={false} lineWidth={41} onPick={noop} {...more} />,
  );
  const info = (fields: Partial<CalendarDay>): CalendarDay =>
    ({ day: "2026-12-30", total: 0, open: 0, done: 0, events: 0, entries: [], ...fields });
  const dot = "background:var(--nx-ink)";

  it("小点只看待办：只有日程的日子没有点，底色照样算上日程", () => {
    const html = cell(info({ total: 2, events: 2 }));
    expect(html).not.toContain(dot);
    expect(html).toContain("cal-lv-2");
    expect(cell(info({ total: 2, open: 1, events: 1 }))).toContain(dot);
  });

  it("读屏文字把待办和日程分开说", () => {
    const label = (fields: Partial<CalendarDay>) => /aria-label="([^"]*)"/.exec(cell(info(fields)))![1];
    expect(label({ total: 3, done: 2, events: 1 })).toBe("12月30日 周三，做完 2 件，1 个日程");
    expect(label({ total: 4, open: 3, events: 1 })).toBe("12月30日 周三，还有 3 件没做，1 个日程");
    expect(label({ total: 1, events: 1 })).toBe("12月30日 周三，1 个日程");
    expect(label({ total: 3, open: 1, done: 2 })).toBe("12月30日 周三，做完 2 件，还有 1 件没做");
    expect(label({})).toBe("12月30日 周三，没有安排");
  });

  it("件数由数据源给的合计换算：日程不算进「没做」和「做完」", async () => {
    const [day] = await (await calendar(mixed, ["跑步"])).days(today, today);
    expect(day).toMatchObject({ total: 6, open: 2, done: 1, events: 3 });
  });

  it("色块：没结束的日程用自己的颜色，已结束的和做完的一样，当天过了钟点的算逾期", async () => {
    const [day] = await (await calendar(mixed, ["跑步"])).days(today, today);
    expect(day.entries.map((e) => [e.label, e.kind, e.color])).toEqual([
      ["校庆", "event", "#4C97D8"], ["站会", "done", undefined], ["周会", "event", "#4C97D8"],
      ["交表", "late", undefined], ["交报告", "open", undefined], ["跑步", "done", undefined],
    ]);
    expect(cell(day, { fullRow: 114 })).toMatch(/class="cal-line cal-line-event" style="--c:#4C97D8"/);
  });
});

describe("K4.7 到下一个整分重读", () => {
  it("10:00:20 → 40 秒后", () => {
    expect(msToNextMinute(new Date(2026, 11, 29, 10, 0, 20))).toBe(40_000);
    expect(msToNextMinute(new Date(2026, 11, 29, 10, 0, 0))).toBe(60_000);
  });

  it("过了整分才算新的一分钟，同一分钟里不重复读", () => {
    const minute = (h: number, m: number, s: number, ms = 0) => minuteOf(new Date(2026, 11, 29, h, m, s, ms));
    expect(minute(10, 0, 20)).toBe(minute(10, 0, 59, 999));
    expect(minute(10, 1, 0)).toBe(minute(10, 0, 20) + 1);
    expect(minute(11, 0, 0)).toBe(minute(10, 0, 0) + 60);
  });
});

describe("系统日程在日历页", () => {
  const now = new Date("2026-12-29T10:00:00");
  const events = sampleEvents(today).filter((e) => e.start_day <= today && today <= e.end_day);
  const titles = events.map((e) => e.title);
  const day = (stale = "") => renderToStaticMarkup(
    <DayList day={today} direction={0} today={today} state={{ plan: { day: today, tasks: [] }, failed: false }}
      specials={specials} events={events} stale={stale} actions={actions} onAdd={noop} onRetry={noop} />,
  );

  it("排在特殊日后面，没有勾选框；没读出来时说明是上次的", () => {
    expect(events.length).toBeGreaterThan(0);
    const order = ["在一起 3 周年", titles[0]];
    expect(titlesIn(day(), order)).toEqual(order);
    expect(day()).not.toContain('role="checkbox"');
    expect(day()).not.toContain("上次的内容");
    const stale = staleText({ failed: true, byDay: new Map([[today, events]]) });
    expect(day(stale)).toContain("系统日程没有读出来，显示的是上次的内容");
    expect(staleText({ failed: false, byDay: new Map() })).toBe("");
  });

  it("整月展开的小卡片也有；只有系统日程的那天不算空", () => {
    const html = renderToStaticMarkup(
      <DayPopover day={today} today={today} state={{ plan: { day: today, tasks: [] }, failed: false }} specials={[]}
        events={events} now={now} anchor={{} as HTMLElement} onClose={noop} onToggleDone={noop} onOpenDetail={noop}
        onOpenSpecial={noop} onOpenEvent={noop} onOpenSystem={noop} />,
    );
    for (const title of titles) expect(html).toContain(title);
    expect(html).not.toContain('role="checkbox"');
  });

  it("「接下来」里跨天的只出现一次，结束的不列，写出日期", () => {
    const [long] = events;
    const ended = { ...long, key: "x", title: "早就结束", begin: +now - 9e6, end: +now - 6e6 };
    const byDay = new Map([[today, [{ ...long, end: +now + 9e8 }, ended]], ["2026-12-30", [{ ...long, end: +now + 9e8 }]]]);
    const list = upcomingEvents(byDay, today, "2026-12-31", now);
    expect(list.map(({ day, event }) => [day, event.key])).toEqual([[today, long.key]]);
    const html = renderToStaticMarkup(<UpcomingList tasks={[]} specials={[]} events={list} today={today} actions={actions} />);
    expect(html).toContain(long.title);
  });
});

describe("月历格子上的系统日程小点", () => {
  const day = "2026-12-30";
  const special = (id: string, color: string) => ({ ...specials[0], day: { ...specials[0].day, id, color } });
  const cell = (more: Partial<ComponentProps<typeof DayCell>> = {}) => renderToStaticMarkup(
    <DayCell day={day} info={undefined} inMonth isToday={false} selected={false} lineWidth={41} onPick={noop} {...more} />,
  );
  const some = (count: number) => Array.from({ length: count }, (_, i): SystemLine =>
    ({ key: `e${i}`, label: "周会", color: "#4C97D8", at: "10:00", ended: false }));
  const colors = (html: string) => {
    const dots = /<span class="cal-dots[^"]*">(.*?)<\/span><\/span>/.exec(html)?.[1] ?? "";
    return [...dots.matchAll(/size-(1|\[5px\]) rounded-full" style="background:([^"]*)"/g)].map((m) => [m[1], m[2]]);
  };
  const month = (systemEvents: ReadonlyMap<string, SystemEvent[]>, view: "week" | "month" = "month", width = 346) => {
    const pages = calendarPages({ month: "2026-12", selected: today }, view === "week", today, 0);
    return renderToStaticMarkup(
      <MonthCard {...pages} view={view} weekStart={0} today={today} space={638} width={width}
        days={new Map()} specials={new Map()} systemEvents={systemLines(systemEvents, new Date("2026-12-29T10:00:00"))}
        onPrev={noop} onNext={noop} onPick={noop} onViewChange={noop}>{null}</MonthCard>,
    );
  };

  it("有就一个点，条数再多也是一个，数字跟着上移；没有就没有点", () => {
    expect(colors(cell({ systemEvents: some(1) }))).toEqual([["1", "#4C97D8"]]);
    expect(colors(cell({ systemEvents: some(9) }))).toHaveLength(1);
    expect(cell({ systemEvents: some(1) })).toContain("--cal-lift:4px");
    expect(cell()).not.toContain("class=\"cal-dots");
    expect(cell()).toContain("--cal-lift:0px");
  });

  it("四个点并存，顺序是还没做完、系统日程、特殊日，放得进格子", () => {
    const info: CalendarDay = { day, total: 1, open: 1, done: 0, events: 0, entries: [] };
    const all = { info, systemEvents: some(2), specials: [special("a", "#C4588F"), special("b", "#C08424"), special("c", "#087F5B")] };
    const dots = colors(cell(all));
    expect(dots).toEqual([["1", "var(--nx-ink)"], ["1", "#4C97D8"], ["[5px]", "#C4588F"], ["[5px]", "#C08424"]]);
    const width = dots.reduce((sum, [size]) => sum + (size === "1" ? 4 : 5), 3 * (dots.length - 1));
    expect(width).toBe(27);
    // 格子 38px、圆角 12px，点的下沿离底边 7px，那里圆角只收进约 1px
    expect(width).toBeLessThanOrEqual(38 - 2 * 2);
    expect(cell(all)).toContain("--cal-lift:4.5px");
  });

  it("选中格上和特殊日一样调浅", () => {
    expect(colors(cell({ systemEvents: some(1), selected: true, specials: [special("a", "#C4588F")] })))
      .toEqual([["1", "color-mix(in srgb, #4C97D8 38%, #fff)"], ["[5px]", "color-mix(in srgb, #C4588F 38%, #fff)"]]);
  });

  it("朗读文字写出几个系统日程，和 AIOlist 的日程分开", () => {
    const label = (more: Parameters<typeof cell>[0]) => /aria-label="([^"]*)"/.exec(cell(more))![1];
    expect(label({ systemEvents: some(2) })).toBe("12月30日 周三，2 个系统日程");
    const info: CalendarDay = { day, total: 2, open: 1, done: 0, events: 1, entries: [] };
    expect(label({ info, systemEvents: some(1) })).toBe("12月30日 周三，还有 1 件没做，1 个日程，1 个系统日程");
    expect(label({})).toBe("12月30日 周三，没有安排");
  });

  it("跨天的每天都有点", () => {
    const [long] = sampleEvents(today).filter((e) => e.start_day < e.end_day && e.all_day);
    const html = month(eventsByDay([long], "2026-12-01", "2026-12-31"));
    const marked = [...html.matchAll(/aria-label="(\d+月\d+日)[^"]*1 个系统日程"/g)].map((m) => m[1]);
    expect(marked).toEqual(["12月28日", "12月29日", "12月30日", "12月31日"]);
    expect(html.match(/class="cal-dots/g)).toHaveLength(4);
  });

  it("没开启时没有点也没有图例；开启后宽屏才列图例，窄屏不挤", () => {
    const byDay = new Map([[today, sampleEvents(today).slice(0, 1)]]);
    for (const view of ["week", "month"] as const) {
      expect(month(new Map(), view, 436)).not.toMatch(/系统日程|#4C97D8/);
      expect(month(byDay, view, 436)).toMatch(/>系统日程</);
      expect(month(byDay, view)).not.toMatch(/>系统日程</);
      expect(month(byDay, view)).toContain("class=\"cal-dots");
    }
    // 单周只看这一周
    expect(month(new Map([["2026-12-07", byDay.get(today)!]]), "week", 436)).not.toMatch(/>系统日程</);
  });
});

describe("整月展开时格子里的系统日程（T17）", () => {
  const now = new Date("2026-12-29T10:00:00");
  const [standup, , , long] = sampleEvents(today);
  const timed = (key: string, title: string, start: string, end: string, more: Partial<SystemEvent> = {}): SystemEvent => ({
    ...standup, key, title, start_time: start, end_time: end,
    begin: +new Date(`${today}T${start}:00`), end: +new Date(`${today}T${end}:00`), ...more,
  });
  const cell = (info: CalendarDay | undefined, events: SystemEvent[], fullRow = 200, more: Partial<ComponentProps<typeof DayCell>> = {}) =>
    renderToStaticMarkup(
      <DayCell day={today} info={info} inMonth isToday={false} selected={false} lineWidth={41} onPick={noop}
        fullRow={fullRow} systemEvents={systemLines(new Map([[today, events]]), now).get(today)} {...more} />,
    );
  const labels = (html: string) => [...html.matchAll(/cal-line-text[^>]*>([^<]*)</g)].map((m) => m[1]);

  it("写出标题，前面有小日历图标，底色用日程自己的颜色，浅的压深", () => {
    const html = cell(undefined, [timed("a", "评审会", "15:00", "16:00", { color: "#ffd666" })]);
    expect(labels(html)).toEqual(["评审会"]);
    const [, color] = /class="cal-line cal-line-event cal-line-icon" style="--c:([^"]*)"><span[^>]*><svg[^>]*width="10"/.exec(html)!;
    expect(color.toLowerCase()).not.toBe("#ffd666");
  });

  it("特殊日最前，其余按时间混着排，全天的在有时间的前面，放不下的写成 +N", async () => {
    const [info] = await (await calendar(mixed.filter((t) => t.kind !== "todo" && t.title !== "跑步"))).days(today, today);
    const events = [long, timed("a", "评审会", "14:00", "14:30")];
    const all = [...info.entries.map((e) => ({ at: e.at, label: e.label }))];
    expect(all).toEqual([
      { at: "", label: "校庆" }, { at: "08:30", label: "站会" }, { at: "15:00", label: "周会" },
      { at: "09:00", label: "交表" }, { at: "20:00", label: "交报告" },
    ]);
    const html = cell({ ...info, entries: info.entries.slice(0, 3) }, events, 400);
    expect(labels(html)).toEqual(["校庆", long.title, "站会"]);
    expect(html).toContain("+2");
    expect(labels(cell({ ...info, entries: info.entries.slice(2, 4) }, [events[1]]))).toEqual(["交表", "评审会", "周会"]);
    expect(labels(cell(info, events, 400, { specials }))).toEqual(["在一起", "校庆", long.title]);
  });

  it("没有钟点的和做完的待办排在最后", async () => {
    const [info] = await (await calendar([
      { title: "跑步", schedule: dueAt(today) }, { title: "交表", schedule: dueAt(today, "09:00") },
    ], ["交表"])).days(today, today);
    expect(labels(cell(info, [timed("a", "评审会", "14:00", "14:30")]))).toEqual(["评审会", "跑步", "交表"]);
  });

  it("已结束的和本应用已结束的一样变灰；跨天的每天都有，后面几天按全天排", () => {
    const html = cell(undefined, [timed("a", "早会", "08:00", "08:30")]);
    expect(html).toMatch(/class="cal-line cal-line-done cal-line-icon"><span/);
    const lines = systemLines(eventsByDay([long], "2026-12-01", "2026-12-31"), now);
    expect([...lines.keys()]).toEqual(["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"]);
    const night = timed("n", "夜车", "21:40", "07:12", { end_day: "2026-12-30", end: +new Date("2026-12-30T07:12:00") });
    const both = systemLines(eventsByDay([night], today, "2026-12-30"), now);
    expect([both.get(today)![0].at, both.get("2026-12-30")![0].at]).toEqual(["21:40", ""]);
  });

  it("重读后内容没变的沿用同一份，格子不重画；变了的只换那一天", () => {
    const read = (title = "评审会") => eventsByDay([
      timed("a", title, "15:00", "16:00"), timed("b", "复盘", "15:00", "16:00", { start_day: "2026-12-30", end_day: "2026-12-30", begin: +now + 9e7, end: +now + 9.1e7 }),
    ], today, "2026-12-30");
    const linesFor = createSystemLines();
    const first = linesFor(read(), now);
    expect(linesFor(read(), now)).toBe(first);
    // 过了一分钟也没有哪条结束
    expect(linesFor(read(), new Date(+now + 60_000))).toBe(first);
    const second = linesFor(read("评审会改到三楼"), now);
    expect(second.get(today)).not.toBe(first.get(today));
    expect(second.get("2026-12-30")).toBe(first.get("2026-12-30"));
    // 到点结束了，那一天要换
    expect(linesFor(read("评审会改到三楼"), new Date("2026-12-29T16:00:00")).get(today)![0].ended).toBe(true);
    // memo 默认逐项比引用，同一个数组就不会重画
    expect((DayCell as unknown as { compare: unknown }).compare).toBeNull();
  });
});
