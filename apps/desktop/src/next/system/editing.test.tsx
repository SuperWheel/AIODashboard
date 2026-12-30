import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { MotionRoot } from "../motion";
import { DaySheet, TodoSheet } from "../sheet";
import type { TodoFormValue } from "../sheet";
import { EMPTY_TODO } from "../sheet/value";
import { createEventActions } from "./eventActions";
import { EventAsks } from "./EventAsks";
import { limitsOf, savedText, toEventForm, toPanel } from "./eventForm";
import { calendarLabel } from "./events";
import type { EventForm } from "./exportTypes";
import { createSampleSystemSource, sampleEvents } from "./sample";
import type { ExportScenario } from "./sampleExport";
import { localDay } from "../model/day";
import { currentTime } from "../model/clock";

vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return { ...react, useLayoutEffect: react.useEffect };
});

const noop = () => {};
const today = localDay(currentTime());
const textOf = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

async function open(id: string, scenario: ExportScenario = "on") {
  const source = createSampleSystemSource("on", scenario);
  vi.spyOn(source, "editEvent");
  const event = sampleEvents(today).find((e) => e.event_id === id)!;
  const [done, notice] = [vi.fn(), vi.fn()];
  const actions = createEventActions(source, event, done, notice);
  await actions.load();
  const view = actions.getSnapshot;
  const asks = () => textOf(renderToStaticMarkup(
    <MotionRoot><EventAsks view={view()} actions={actions} today={today} /></MotionRoot>,
  ));
  const panel = () => {
    const { detail, edit } = view();
    return renderToStaticMarkup(
      <MotionRoot>
        <TodoSheet mode="edit" initial={edit!.before} system={limitsOf(detail!, edit!.scope)} tags={[]} onSave={noop} onClose={noop} />
      </MotionRoot>,
    );
  };
  /** 面板里改了几项之后点保存 */
  const save = (patch: Partial<TodoFormValue> = {}) => actions.save({ ...EMPTY_TODO, ...view().edit!.before, ...patch });
  return { source, actions, view, done, notice, asks, panel, save };
}
/** 那一行的按钮能不能点 */
const locked = (html: string, label: string) => new RegExp(`<button[^>]*disabled=""[^>]*>(?:<span[^>]*>)?${label}`).test(html);

describe("编辑系统日程的面板（T19）", () => {
  it("只有系统日历存得下的几项", async () => {
    const t = await open("102");
    t.actions.ask("edit");
    const html = t.panel();
    const text = textOf(html);
    for (const shown of ["编辑日程", "全天", "开始", "结束", "重复", "提醒", "地点"]) expect(text).toContain(shown);
    for (const hidden of ["颜色", "备注", "标签", "子任务", "链接", "图片", "闹钟提醒", "删除"]) expect(html).not.toContain(hidden);
    expect(html).not.toContain('role="tab"');
  });

  it("重复的先选改哪一次：只改这一次时没有「重复」", async () => {
    const t = await open("101");
    t.actions.ask("edit");
    expect(t.asks()).toMatch(/编辑重复日程 只改这一次 改整个系列/);
    await t.actions.confirm();
    expect(t.view()).toMatchObject({ ask: null, edit: { scope: "once" } });
    expect(textOf(t.panel())).not.toContain("重复");
    t.actions.closeEdit();
    t.actions.ask("edit");
    t.actions.setScope("series");
    await t.actions.confirm();
    expect(textOf(t.panel())).toContain("重复 每周");
  });

  it("规则写不出来：改系列时时间和重复不能点，写明原因；只改这一次时能改", async () => {
    const t = await open("106");
    t.actions.ask("edit");
    t.actions.setScope("series");
    await t.actions.confirm();
    const html = t.panel();
    expect(textOf(html)).toContain("要改时间，请选「只改这一次」");
    expect(locked(html, "重复")).toBe(true);
    expect(html.match(/<button[^>]*role="switch"[^>]*disabled=""/)).not.toBeNull();
    expect(html.match(/aria-label="(开始|结束)[^"]*"[^>]*disabled=""/g)).toHaveLength(4);
    t.actions.closeEdit();
    t.actions.ask("edit");
    await t.actions.confirm();
    expect(textOf(t.panel())).not.toContain("要改时间");
  });

  it("提醒写不全的：提醒那一行不能点，写明原因", async () => {
    const t = await open("103");
    t.actions.ask("edit");
    const html = t.panel();
    expect(locked(html, "提醒")).toBe(true);
    expect(textOf(html)).toContain("要改请到系统日历里改");
  });
});

describe("保存", () => {
  it("只交改过的，其余照原样；存好后关上、重读、提示", async () => {
    const t = await open("101");
    const { form, token } = t.view().detail!;
    t.actions.ask("edit");
    t.actions.setScope("series");
    await t.actions.confirm();
    await t.save({ title: " 年终总结 " });
    expect(t.source.editEvent).toHaveBeenCalledExactlyOnceWith(token, "series", { ...form, title: "年终总结" }, false);
    expect(t.done).toHaveBeenCalledTimes(1);
    expect(t.notice).toHaveBeenCalledExactlyOnceWith("已改到系统日历");
    expect(t.view().edit).toBeNull();
  });

  it("什么都没改就直接关上，不写", async () => {
    const t = await open("103");
    t.actions.ask("edit");
    await t.save();
    expect(t.source.editEvent).not.toHaveBeenCalled();
    expect(t.view().edit).toBeNull();
    expect(t.done).not.toHaveBeenCalled();
  });

  it("有参与人：先问，取消不写；确认后用同一份凭据再交一次", async () => {
    const t = await open("102");
    const { token } = t.view().detail!;
    t.actions.ask("edit");
    await t.save({ location: "线上" });
    expect(t.asks()).toContain("通知参与人？ 这条日程有其他参与人，保存后系统日历可能会通知他们");
    expect(t.done).not.toHaveBeenCalled();
    t.actions.cancelGuests();
    expect(t.view()).toMatchObject({ guests: null, edit: { stale: false } });
    await t.save({ location: "线上" });
    await t.actions.confirmGuests();
    const calls = vi.mocked(t.source.editEvent).mock.calls;
    expect(calls.map((c) => [c[0], c[3]])).toEqual([[token, false], [token, false], [token, true]]);
    expect(calls[2][2].location).toBe("线上");
    expect(t.done).toHaveBeenCalledTimes(1);
  });

  it("系统日历改写了的写明是哪一项", async () => {
    const t = await open("104", "edit_changed");
    t.actions.ask("edit");
    await t.save({ location: "北京南站出站口" });
    expect(t.notice).toHaveBeenCalledExactlyOnceWith("已改到系统日历。地点和你填的不一样，以系统日历存下的为准");
    expect(savedText(["start_time", "time", "reminders"])).toContain("时间、提醒和你填的不一样");
  });

  it("打开以后系统里又改过：提示重新打开，面板留着，关掉时详情一起关、重读", async () => {
    const t = await open("104");
    t.actions.ask("edit");
    vi.mocked(t.source.editEvent).mockRejectedValue(new Error("冲突：preview_changed"));
    const real = t.source.eventDetail;
    t.source.eventDetail = async (event) => ({ ...(await real(event)), title: "爸妈改到周四来" });
    await t.save({ title: "接爸妈" });
    expect(t.notice).toHaveBeenLastCalledWith("这条日程刚在系统日历里改过，请重新打开");
    expect(t.view().edit).toMatchObject({ stale: true });
    expect(t.source.editEvent).toHaveBeenCalledTimes(1);
    await t.save({ title: "接爸妈" });
    expect(t.source.editEvent).toHaveBeenCalledTimes(1);
    expect(t.done).not.toHaveBeenCalled();
    t.actions.closeEdit();
    expect(t.done).toHaveBeenCalledTimes(1);
  });

  it("只是凭据过期、内容没变：换一张新的接着存", async () => {
    const t = await open("104");
    t.actions.ask("edit");
    const before = t.view().detail!.token;
    vi.mocked(t.source.editEvent).mockRejectedValueOnce(new Error("preview_changed"));
    await t.save({ title: "接爸妈" });
    const tokens = vi.mocked(t.source.editEvent).mock.calls.map(([token]) => token);
    expect(tokens).toHaveLength(2);
    expect(tokens[1]).not.toBe(before);
    expect(t.done).toHaveBeenCalledTimes(1);
  });

  it("没给权限时说明没有保存，面板留着能再试", async () => {
    const t = await open("104");
    t.actions.ask("edit");
    vi.mocked(t.source.editEvent).mockResolvedValueOnce({ saved: false, reason: "calendar_permission" });
    await t.save({ title: "接爸妈" });
    expect(t.notice).toHaveBeenLastCalledWith("没有日历权限，没有保存");
    await t.save({ title: "接爸妈" });
    expect(t.done).toHaveBeenCalledTimes(1);
  });
});

describe("面板取值和系统日历的写法互换", () => {
  const form: EventForm = {
    title: "跨年", location: "", all_day: false, start_day: "2026-12-31", start_time: "22:00", end_day: "2026-12-31", end_time: "00:00",
    reminders: [30], repeat: "none", repeat_interval: 1, repeat_weekdays: [],
  };
  it("正好半夜结束的，面板里写第二天 00:00，交回去再换回来", () => {
    const before = toPanel(form, "series", { color: "#2f7fd8" });
    expect(before.schedule.end).toEqual({ day: "2027-01-01", time: "00:00" });
    const back = (patch: Partial<TodoFormValue["schedule"]>) =>
      toEventForm(form, before, { ...before, schedule: { ...before.schedule, ...patch } });
    expect(back({})).toEqual(form);
    expect(back({ start: { day: "2026-12-31", time: "21:00" } })).toEqual({ ...form, start_time: "21:00" });
    expect(back({ end: { day: "2027-01-01", time: "00:30" } })).toMatchObject({ end_day: "2027-01-01", end_time: "00:30" });
    expect(back({ all_day: true, start: { day: "2026-12-31", time: null }, end: { day: "2026-12-31", time: null } }))
      .toMatchObject({ all_day: true, start_time: null, end_day: "2026-12-31", end_time: null });
  });
});

it("资源名样式的日历名不给用户看（T18）", () => {
  expect(calendarLabel("calendar_displayname_local")).toBe("手机本地日历");
  for (const name of ["工作", "work", "me@example.com", "My_Calendar", "work.home"]) expect(calendarLabel(name)).toBe(name);
});

describe("读入的特殊日的编辑面板", () => {
  const html = (origin?: { readonly: boolean }) => renderToStaticMarkup(
    <MotionRoot>
      <DaySheet mode="edit" kind="birthday" initial={{ title: "奶奶生日", date: "1945-05-01" }} origin={origin} onSave={noop} onClose={noop} />
    </MotionRoot>,
  );
  it("写明来源；只读的名称、日期、重复不能改，其他照常", () => {
    expect(html()).not.toContain("来自系统日历");
    expect(html({ readonly: false })).toContain("来自系统日历");
    expect(html({ readonly: false })).not.toMatch(/readOnly|readonly=""/);
    const text = html({ readonly: true });
    expect(text).toContain("名称、日期和重复改不了");
    expect(text).toMatch(/readonly=""/i);
    expect(text).toMatch(/aria-label="日期：1945-05-01"[^>]*disabled=""/);
    expect(locked(text, "重复")).toBe(true);
    expect(locked(text, "提醒")).toBe(false);
  });
});
