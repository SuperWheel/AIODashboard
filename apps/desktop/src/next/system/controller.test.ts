import { describe, expect, it, vi } from "vitest";
import { createSystemController } from "./controller";
import { feedOf } from "./feed";
import { createSampleSystemSource, type Scenario } from "./sample";
import type { SystemSource } from "./types";

async function open(scenario: Scenario, patch: Partial<SystemSource> = {}) {
  const source = { ...createSampleSystemSource(scenario), ...patch };
  for (const key of ["setConnector", "events", "openSettings", "requestReminder"] as const) {
    vi.spyOn(source, key);
  }
  const notice = vi.fn();
  const controller = createSystemController(source, notice);
  await controller.load();
  return { source, controller, notice, view: controller.getSnapshot };
}

/** 有权限，但还没选过日历 */
async function fresh() {
  const source = createSampleSystemSource("off");
  await source.requestConnector("system_calendar");
  return open("off", source);
}

describe("打开系统日历", () => {
  it("没选过日历时先选，点「完成」才保存", async () => {
    const { source, controller, view } = await fresh();
    await controller.setShow(true);
    // 建议的预先勾上：节假日和生日是只读的，不勾
    expect(view().step).toMatchObject({ kind: "calendars", picked: ["11", "12", "13"] });
    controller.toggleCalendar("13");
    controller.toggleCalendar("14");
    expect(source.setConnector).not.toHaveBeenCalled();
    expect(view().calendar?.settings.show).toBe(false);

    await controller.finishCalendars();
    expect(source.setConnector).toHaveBeenCalledExactlyOnceWith(
      "system_calendar", { show: true, calendars: ["11", "12", "14"] },
    );
    expect(view()).toMatchObject({ step: null, calendar: { state: "on" } });
  });

  it("选过日历的直接打开，不再问一遍", async () => {
    const { source, controller, view } = await open("on");
    await controller.setShow(false);
    await controller.setShow(true);
    expect(source.setConnector).toHaveBeenLastCalledWith("system_calendar", { show: true });
    expect(view()).toMatchObject({ step: null, calendar: { state: "on", settings: { calendars: ["11", "12", "13"] } } });
  });

  it("中途关掉或一个都没选时不保存", async () => {
    const { source, controller, view } = await fresh();
    await controller.setShow(true);
    controller.cancel();
    await controller.setShow(true);
    for (const id of ["11", "12", "13"]) controller.toggleCalendar(id);
    await controller.finishCalendars();
    controller.cancel();
    expect(source.setConnector).not.toHaveBeenCalled();
    expect(view().calendar?.settings.show).toBe(false);
  });

  it("权限刚被收回：保持关闭，说明要先打开哪一项", async () => {
    const { source, controller, view, notice } = await open("blocked");
    await controller.setShow(true);
    expect(notice).toHaveBeenCalledWith("没有日历权限，先把「读取日历」打开");
    expect(view()).toMatchObject({ step: null, busy: false, calendar: { settings: { show: false } } });
    expect(source.setConnector).not.toHaveBeenCalled();
  });

  it("列表是空的也给出那一步，由页面说明原因", async () => {
    const { controller, view } = await open("empty");
    await controller.setShow(true);
    expect(view().step).toEqual({ kind: "calendars", list: [], picked: [] });
  });

  it("没存上时停在选日历那一步，选的不丢", async () => {
    const { controller, view, notice } = await open("on", { setConnector: async () => { throw new Error(); } });
    await controller.chooseCalendars();
    controller.toggleCalendar("12");
    await controller.finishCalendars();
    expect(notice).toHaveBeenCalledWith("没有存上，再试一次");
    expect(view()).toMatchObject({ busy: false, step: { picked: ["11", "13"] } });
  });
});

describe("打开之后", () => {
  it("更换日历时勾着现在用的；要重新选时用建议的", async () => {
    const used = await open("on");
    await used.source.setConnector("system_calendar", { calendars: ["14"] });
    await used.controller.load();
    await used.controller.chooseCalendars();
    expect(used.view().step).toMatchObject({ picked: ["14"] });

    const lost = await open("reselect");
    await lost.controller.chooseCalendars();
    expect(lost.view().step).toMatchObject({ picked: ["11", "12", "13"] });
    await lost.controller.finishCalendars();
    expect(lost.view().calendar?.settings.needs_reselect).toBe(false);
  });

  it("助手的开关：打开前先说明，同意才写", async () => {
    const { source, controller, view } = await open("on");
    controller.setAssistant(true);
    expect(view().step).toEqual({ kind: "assistant" });
    controller.cancel();
    expect(source.setConnector).not.toHaveBeenCalled();
    controller.setAssistant(true);
    await controller.acceptAssistant();
    expect(source.setConnector).toHaveBeenCalledExactlyOnceWith("system_calendar", { assistant: true });
  });

  it("关掉时助手的开关一起关，日历页留着的内容清掉", async () => {
    const { source, controller, view } = await open("on");
    await controller.acceptAssistant();
    const feed = feedOf(source);
    feed.open("2000-01-01", "2000-01-02");
    await vi.waitFor(() => expect(feed.getSnapshot().state).toBe("on"));
    await controller.setShow(false);
    expect(source.setConnector).toHaveBeenLastCalledWith("system_calendar", { show: false, assistant: false });
    expect(view().calendar).toMatchObject({ state: "off", settings: { assistant: false } });
    expect(feed.getSnapshot().state).toBeNull();
  });

  it("读的途中改了开关，不会被读到的旧值盖回去", async () => {
    const t = await open("on");
    const old = await t.source.connector("system_calendar");
    let release = () => {};
    const usual = t.source.connector;
    t.source.connector = async (id) => {
      t.source.connector = usual;
      await new Promise<void>((done) => { release = done; });
      void id;
      return old;
    };
    const loading = t.controller.load();
    await t.controller.setShow(false);
    release();
    await loading;
    expect(t.view().calendar?.settings.show).toBe(false);
  });

  it("读不出来时记下，之前读到的留着", async () => {
    const down = async () => { throw new Error(); };
    const never = await open("on", { connector: down, reminderStatus: down });
    expect(never.view()).toMatchObject({ failed: true, calendar: null });
    const once = await open("on");
    once.source.connector = down;
    await once.controller.load();
    expect(once.view()).toMatchObject({ failed: false, calendar: { state: "on" } });
  });
});

describe("提醒的权限", () => {
  it("没问过就请求，不再弹窗就去系统设置", async () => {
    const fresh = await open("off");
    await fresh.controller.allowReminder();
    expect(fresh.view().reminder?.access).toBe("granted");
    const blocked = await open("blocked");
    await blocked.controller.allowReminder();
    expect(blocked.source.requestReminder).not.toHaveBeenCalled();
    expect(blocked.source.openSettings).toHaveBeenCalledWith("notification");
  });

  it("请求了没同意，提示一句", async () => {
    const { controller, notice } = await open("denied");
    await controller.allowReminder();
    expect(notice).toHaveBeenCalledWith("通知没有打开，现在不会提醒");
  });
});
