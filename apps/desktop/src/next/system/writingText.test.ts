import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExportItemInfo, ExportStatus } from "./exportTypes";
import {
  blockedText, cloudText, countText, defaultScope, deleteFailText, editFailText, hasCode, keptText, noteText, pauseText, pendingMark, pendingText, ringText,
  skippedText, writeText,
} from "./exportText";
import { alarmRow, enableAlarm, enableReminder, NO_ALARM, readAlarm, remindWarning, type AlarmInfo } from "./alarm";
import { createExporting } from "./exporting";
import type { ReminderStatus } from "./types";
import { createOriginals, LOOKUP_MS } from "./originals";
import { createSampleSystemSource } from "./sample";
import { afterSave, MAY_LATE, partlyText } from "../shell/saved";
import { EMPTY_TODO } from "../sheet/value";
import { NOT_ON } from "./permission";

const item = (id: string) => ({ kind: "todo" as const, id, title: id, day: null, time: null, repeat: false });
const status = (patch: Partial<ExportStatus> = {}): ExportStatus => ({
  state: "on", paused: null, calendar: null, system_rings: true, linked: 0, waiting: 0, failed: 0,
  missing: [], deletes: [], conflicts: [], notes: [], unwritten: 0, withdraw: 0, days: { on: false, count: 0 }, ...patch,
});
const info = (patch: Partial<ExportItemInfo> = {}): ExportItemInfo => ({
  linked: true, origin: "aiolist", note: null, alarm: null, alarm_supported: true, reminded_by: "system", ...patch,
});
beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  });
});

describe("文字", () => {
  it("跳过的按原因合并，可能重复的不重复算", () => {
    const skipped = [
      { item: item("a"), reason: "past" }, { item: item("b"), reason: "past" },
      { item: item("c"), reason: "duplicate" }, { item: item("d"), reason: "以后新加的" },
    ];
    expect(skippedText({ skipped, duplicates: [{ item: item("c"), matches: [] }] }))
      .toBe("跳过 3 条：已经过去 2 条、现在写不了 1 条");
    expect(skippedText({ skipped: [], duplicates: [] })).toBe("");
  });
  it("条数、排队和失败", () => {
    expect(writeText({ write: [item("a")], with_reminders: 0 }, 1)).toBe("将写入 2 条");
    expect(countText({ waiting: 2, failed: 1 })).toBe("还在排队 2 条，没写成 1 条，会自动重试");
    expect(countText({ waiting: 0, failed: 0 })).toBe("");
  });
  it("只在本机的日历不说会同步到云端", () => {
    const base = { id: "1", name: "本机", color: "#111111", account_name: "", visible: true, writable: true, primary: true, dingtalk: false };
    expect(cloudText({ ...base, account_type: "LOCAL" })).toContain("不会同步到云端");
    expect(cloudText({ ...base, account_type: "com.google" })).toBe("标题会随这个账号同步到云端。");
  });
  it("暂停的原因各有按钮，正常时没有", () => {
    expect(pauseText(status())).toBeNull();
    expect(pauseText(status({ state: "needs_permission" }))?.action).toBe("authorize");
    expect(pauseText(status({ state: "paused", paused: "empty" }))?.action).toBe("rewrite");
    expect(pauseText(status({ state: "paused", paused: "disconnected" }))?.action).toBe("retry");
    expect(pauseText(status({ state: "paused", paused: "dingtalk" }))?.action).toBeNull();
  });
  it("认不出的原因有兜底，报错前面带着别的话也认得", () => {
    expect(noteText("没见过")).toBe("没有同步好，之后会再试");
    expect(hasCode("校验失败：preview_changed", "preview_changed")).toBe(true);
    expect(hasCode(new Error("别的"), "preview_changed")).toBe(false);
  });
  it("冲突不算等决定的；记号里没有标题", () => {
    const at = { id: "k", item: item("a"), field: "title" as const, ours: "", system: "", created_at: "" };
    expect(pendingText(status({ conflicts: [at] }))).toBe("");
    const waiting = status({ missing: [{ ...item("2"), title: "私事" }, item("1")] });
    expect(pendingMark(waiting)).toBe("|1,2|");
  });
  it("撤不回来的原因有兜底", () => {
    expect(keptText("calendar_guests")).toContain("有其他参与人");
    expect(keptText("没见过")).toBe("现在撤不回来");
  });
  it("钉钉的：没改成、没删成、撤不回来都指到钉钉里", () => {
    expect(editFailText("calendar_dingtalk")).toContain("要修改请到钉钉里改");
    for (const text of [deleteFailText("calendar_dingtalk"), keptText("calendar_dingtalk")]) {
      expect(text).toContain("要删请到钉钉里删");
    }
  });
  it("只读的写明改不了；有参与人的不拦；不重复的按整条处理", () => {
    const detail = {
      token: "t", title: "", day: "2026-12-30", time: null, calendar_name: "", writable: false, dingtalk: false, has_guests: true,
      repeating: false, series: false, can_delete: false, can_edit: false, edit_reason: "calendar_readonly" as const,
      rule_locked: false, remind_locked: false, form: {
        title: "", location: "", all_day: true, start_day: "2026-12-30", start_time: null, end_day: "2026-12-30", end_time: null,
        reminders: [], repeat: "none" as const, repeat_interval: 1, repeat_weekdays: [],
      },
    };
    expect(blockedText(detail)).toEqual({ text: "这个日历是只读的，AIOlist 改不了。", open: false });
    expect(blockedText({ ...detail, dingtalk: true })).toEqual({ text: "这是钉钉的日程，要修改请到钉钉里改。", open: false });
    expect(blockedText({ ...detail, writable: true })).toMatchObject({ open: true });
    expect(blockedText({ ...detail, writable: true, can_edit: true })?.text).toContain("请到系统日历里删");
    expect(blockedText({ ...detail, writable: true, can_edit: true, can_delete: true })).toBeNull();
    expect([defaultScope({ repeating: true }), defaultScope({ repeating: false })]).toEqual(["once", "series"]);
  });
});

describe("等决定的事只提示一次", () => {
  it("同一批不重复提示，点「去处理」打开系统日历的详情", async () => {
    const notice = vi.fn();
    const exporting = createExporting(createSampleSystemSource("on", "missing"), notice);
    const open = vi.fn();
    exporting.setOpenPage(open);
    exporting.sync();
    await new Promise((done) => setTimeout(done));
    exporting.sync();
    await new Promise((done) => setTimeout(done));
    expect(notice).toHaveBeenCalledTimes(1);
    expect(notice.mock.calls[0][0]).toBe("有 4 条在系统日历里不见了，要你决定");
    notice.mock.calls[0][1].run();
    expect(open).toHaveBeenCalledTimes(1);
  });
});

describe("日程的闹钟提醒", () => {
  const ready: AlarmInfo = { kind: "event", supported: true, connected: true, item: null, notify: "granted", exact: true };
  const row = (patch: object) => alarmRow({ on: true, saved: false, reminders: 1, info: ready, ...patch });
  it("手机不支持：没开过的不显示，开着的只写普通提醒", () => {
    const none: AlarmInfo = { ...NO_ALARM, kind: "event" };
    expect(row({ on: false, info: none })).toBeNull();
    expect(row({ info: none })).toEqual({ toggle: false, disabled: true, note: "这台手机只有普通提醒" });
  });
  it("没有提醒时不能开", () => expect(row({ reminders: 0 })).toMatchObject({ toggle: true, disabled: true }));
  it("没接系统日历能开，写明现在只弹通知", () => {
    expect(row({ info: { ...ready, connected: false } })).toEqual({
      toggle: true, disabled: false, note: "连接系统日历后才按闹钟方式提醒，现在只弹通知",
    });
  });
  it("写由系统日历按闹钟方式提醒，哪种情况都不保证会响", () => {
    expect(row({})?.note).toBe("交给系统日历按闹钟方式提醒");
    expect(row({ on: false })?.note).toBe("交给系统日历按闹钟方式提醒");
    expect(row({ reminders: 2 })?.note).toBe("只有最晚的那个按闹钟方式提醒");
    for (const on of [true, false]) for (const connected of [true, false]) for (const reminders of [0, 1, 2]) {
      expect(row({ on, reminders, info: { ...ready, connected } })?.note).not.toContain("响");
    }
  });
  it("手机的权限不影响日程的说明", () => {
    for (const patch of [{ notify: "denied" }, { exact: false }] as const) {
      expect(row({ info: { ...ready, ...patch } })).toEqual(row({}));
    }
  });
  it("编辑时：没存下闹钟写「只有普通提醒」，没人提醒写「现在不会提醒」并能开启", () => {
    const warn = (patch: Partial<AlarmInfo>, more = {}) =>
      remindWarning({ alarm: true, coming: true, info: { ...ready, ...patch }, ...more });
    expect(warn({ item: info({ note: "alarm_unavailable" }) })).toEqual({ text: "只有普通提醒", enable: false });
    expect(warn({ item: info({ reminded_by: "none" }), notify: "denied" })).toEqual({ text: "现在不会提醒", enable: true });
    expect(warn({ item: info({ reminded_by: "none" }), notify: "denied" }, { coming: false })).toBeNull();
    expect(warn({ item: info({ reminded_by: "aiolist" }), notify: "blocked" })).toEqual({ text: "现在不会提醒", enable: true });
    expect(warn({ item: info({ reminded_by: "system" }), notify: "blocked" })).toBeNull();
    expect(warn({ item: info({ alarm: true }) })).toBeNull();
    expect(warn({ item: null })).toBeNull();
  });
  it("读不到时按不支持算，不报错", async () => {
    const broken = async () => { throw new Error("no command"); };
    expect(await readAlarm({ exportStatus: broken, exportItem: broken, reminderStatus: broken }, "tdo_1")).toEqual(NO_ALARM);
  });
  it("不再弹窗的去系统设置，其他的直接问", async () => {
    const ask = async (access: "blocked" | "denied") => {
      const reminder = { supported: true, access, exact: true };
      const source = {
        reminderStatus: vi.fn(async () => reminder),
        requestReminder: vi.fn(async () => ({ ...reminder, access: "granted" as const })),
        openSettings: vi.fn(async () => {}),
      };
      await enableReminder(source as never, vi.fn());
      return [source.requestReminder.mock.calls.length, source.openSettings.mock.calls];
    };
    expect(await ask("blocked")).toEqual([0, [["notification"]]]);
    expect(await ask("denied")).toEqual([1, []]);
  });
});

describe("T46 待办的闹钟提醒", () => {
  // 系统日历不支持闹钟、也没连接，都不影响待办
  const ready: AlarmInfo = { kind: "todo", supported: false, connected: false, item: null, notify: "granted", exact: true };
  const row = (patch: Partial<AlarmInfo> = {}, more = {}) =>
    alarmRow({ on: true, saved: false, reminders: 1, info: { ...ready, ...patch }, ...more });
  const on = { toggle: true, disabled: false, note: "到点由 AIOlist 像闹钟一样响，最多响 5 分钟" };

  it("手机上都有开关，写明怎么响；连没连系统日历都一样", () => {
    expect(row()).toEqual(on);
    expect(row({ supported: true, connected: true })).toEqual(on);
    expect(row({}, { on: false })).toEqual({ ...on, note: "打开后，到点由 AIOlist 像闹钟一样响" });
    expect(row({}, { reminders: 0 })).toEqual({ toggle: true, disabled: true, note: "先选一个提醒" });
  });
  it("几个提醒时只有最晚的那个响", () => {
    expect(row({}, { reminders: 2 })?.note).toBe("到点由 AIOlist 像闹钟一样响，最多响 5 分钟；只限最晚的那个，其他只弹通知");
  });
  it("没有通知权限写明不会响，没有精确权限写明可能晚；都缺时先说通知", () => {
    const silent = { text: "没有通知权限，现在不会响", need: "notification" };
    for (const notify of ["unasked", "denied", "blocked"] as const) {
      expect(row({ notify })).toEqual({ ...on, lack: silent });
      expect(row({ notify, exact: false })?.lack).toEqual(silent);
    }
    expect(row({ exact: false })).toEqual({ ...on, lack: { text: "没有「闹钟和提醒」权限，可能晚几分钟", need: "exact_alarm" } });
  });
  it("没打开或没选提醒时不说缺权限", () => {
    const none = { notify: "denied", exact: false } as const;
    expect(row(none, { on: false })?.lack).toBeUndefined();
    expect(row(none, { reminders: 0 })?.lack).toBeUndefined();
  });
  it("电脑上：没开过的不显示，开着的只写普通提醒", () => {
    expect(row({ notify: null, exact: false }, { on: false })).toBeNull();
    expect(row({ notify: null, exact: false })).toEqual({ toggle: false, disabled: true, note: "这台手机只有普通提醒" });
  });
  it("哪种情况都不提系统日历", () => {
    for (const notify of ["granted", "denied", null] as const) for (const exact of [true, false])
      for (const open of [true, false]) for (const reminders of [0, 1, 2]) for (const saved of [true, false]) {
        const text = JSON.stringify(row({ notify, exact, supported: true, item: info({ alarm: false }) }, { on: open, reminders, saved }));
        expect(text).not.toContain("系统日历");
      }
  });
  it("编辑时：没人提醒照旧写并能开启，不再写「只有普通提醒」", () => {
    const warn = (patch: Partial<AlarmInfo>) =>
      remindWarning({ alarm: true, coming: true, info: { ...ready, supported: true, connected: true, ...patch } });
    expect(warn({ item: info({ reminded_by: "none" }), notify: "denied" })).toEqual({ text: "现在不会提醒", enable: true });
    expect(warn({ item: info({ note: "alarm_unavailable" }) })).toBeNull();
    expect(warn({ item: info({ alarm: false }) })).toBeNull();
  });

  const phone = (access: "granted" | "denied" | "blocked", exact: boolean) => {
    const now = { supported: true, access, exact, scheduled: 0, next: null } as ReminderStatus;
    const broken = async () => { throw new Error("no command"); };
    return {
      now,
      exportStatus: broken, exportItem: broken,
      reminderStatus: async () => ({ ...now }),
      requestReminder: vi.fn(async () => { now.access = "granted"; return { ...now }; }),
      // 用户在系统设置里打开了
      openSettings: vi.fn(async (kind: string) => {
        if (kind === "exact_alarm") now.exact = true;
        else now.access = "granted";
      }),
    };
  };
  const lackAfter = async (source: ReturnType<typeof phone>) => {
    const read = async () => alarmRow({ on: true, saved: false, reminders: 1, info: await readAlarm(source) })?.lack;
    const before = await read();
    let after: ReturnType<typeof read> | undefined;
    await enableAlarm(source, before!.need, () => { after = read(); }, vi.fn());
    return [before?.need, await after];
  };
  it("缺通知权限点「去开启」：直接问，被系统拒绝过的去系统设置，之后重新读", async () => {
    const asked = phone("denied", true);
    expect(await lackAfter(asked)).toEqual(["notification", undefined]);
    expect(asked.requestReminder).toHaveBeenCalledTimes(1);
    expect(asked.openSettings).not.toHaveBeenCalled();
    const blocked = phone("blocked", true);
    expect(await lackAfter(blocked)).toEqual(["notification", undefined]);
    expect(blocked.openSettings).toHaveBeenCalledExactlyOnceWith("notification");
  });
  it("缺「闹钟和提醒」权限点「去开启」：打开那一页设置，之后重新读", async () => {
    const source = phone("granted", false);
    expect(await lackAfter(source)).toEqual(["exact_alarm", undefined]);
    expect(source.openSettings).toHaveBeenCalledExactlyOnceWith("exact_alarm");
    expect(source.requestReminder).not.toHaveBeenCalled();
  });
  it("两项都缺：打开通知以后接着说另一项", async () => {
    expect(await lackAfter(phone("denied", false))).toMatchObject(["notification", { need: "exact_alarm" }]);
  });
  it("系统设置打不开时说一声，也重新读", async () => {
    const source = { ...phone("granted", false), openSettings: async () => { throw new Error("no"); } };
    const [reread, notice] = [vi.fn(), vi.fn()];
    await enableAlarm(source, "exact_alarm", reread, notice);
    expect(notice).toHaveBeenCalledExactlyOnceWith("系统设置没有打开");
    expect(reread).toHaveBeenCalledTimes(1);
  });
});

describe("删除由系统日程转来的待办", () => {
  afterEach(() => void vi.useRealTimers());
  it("写明原日程也会删，确认后才删原日程", async () => {
    const source = createSampleSystemSource("on", "converted");
    const spy = vi.spyOn(source, "confirmDeletes");
    const { detail, after } = await createOriginals(source, vi.fn()).check(["1"]);
    expect(detail).toContain("系统日历里原来的日程也会删掉，找不回来");
    expect(spy).not.toHaveBeenCalled();
    await after();
    expect(spy).toHaveBeenCalledExactlyOnceWith([{ kind: "todo", id: "1" }]);
  });
  it("自己建的、查不到的、查得太慢的都按普通待办删", async () => {
    const plain = async (exportItem: () => Promise<ExportItemInfo>) => {
      const source = { ...createSampleSystemSource("on", "on"), exportItem };
      return (await createOriginals(source, vi.fn()).check(["1"])).detail;
    };
    expect(await plain(async () => info())).toBe("");
    expect(await plain(async () => { throw new Error("no"); })).toBe("");
    vi.useFakeTimers();
    const slow = plain(() => new Promise(() => {}));
    await vi.advanceTimersByTimeAsync(LOOKUP_MS);
    expect(await slow).toBe("");
  });
});

describe("删除从系统日历读入的特殊日", () => {
  const day = (id: string, source: "aiolist" | "system", source_readonly = false) => ({ id, source, source_readonly });
  it("自己建的不查；读入的写明原来的也会删，只读日历里的留着", async () => {
    const source = createSampleSystemSource("on", "days");
    const [look, remove] = [vi.spyOn(source, "exportItem"), vi.spyOn(source, "confirmDeletes")];
    const originals = createOriginals(source, vi.fn());
    expect((await originals.checkDays([day("1", "aiolist")])).detail).toBe("");
    expect(look).not.toHaveBeenCalled();
    const one = await originals.checkDays([day("2", "system")]);
    expect(one.detail).toContain("这个是从系统日历读入的，系统日历里原来的日程也会删掉");
    await one.after();
    expect(remove).toHaveBeenCalledExactlyOnceWith([{ kind: "special_day", id: "2" }]);
    const kept = await originals.checkDays([day("3", "system", true)]);
    expect(kept.detail).toBe("系统日历里原来的日程在只读日历里，不会跟着删。");
    await kept.after();
    expect(remove).toHaveBeenCalledTimes(1);
    expect((await originals.checkDays([day("1", "aiolist"), day("2", "system"), day("3", "system", true)])).detail)
      .toMatch(/其中 1 个是从系统日历读入的.*另有 1 个/);
  });
});

describe("存好之后的提示", () => {
  const value = { ...EMPTY_TODO, kind: "event" as const, title: "开会", reminders: [0] };
  const off = { supported: true, access: "blocked", exact: true };
  const run = async (state: ExportStatus["state"], partly = "", reminders = [0]) => {
    const notice = vi.fn();
    const source = {
      reminderStatus: async () => off, requestReminder: async () => off, exportStatus: async () => status({ state }),
    };
    await afterSave(source as never, { ...value, reminders }, partly, notice);
    return notice.mock.calls.map(([text]) => text);
  };
  it("没权限只说一次；系统日历在提醒时不说；不带提醒的不问", async () => {
    expect(await run("off")).toEqual([NOT_ON]);
    expect(await run("on")).toEqual([]);
    expect(await run("off", "", [])).toEqual([]);
  });
  it("待办不写进系统日历，写入开着也要说不会提醒", async () => {
    const notice = vi.fn();
    const source = { reminderStatus: async () => off, requestReminder: async () => off, exportStatus: async () => status() };
    await afterSave(source as never, { ...value, kind: "todo" }, "", notice);
    expect(notice).toHaveBeenCalledExactlyOnceWith(NOT_ON);
  });
  it("写进系统日历但那边不会弹时，照样说不会提醒", async () => {
    const notice = vi.fn();
    const source = {
      reminderStatus: async () => off, requestReminder: async () => off,
      exportStatus: async () => status({ system_rings: false }),
    };
    await afterSave(source as never, value, "", notice);
    expect(notice).toHaveBeenCalledExactlyOnceWith(NOT_ON);
    expect(ringText({ system_rings: false })).toContain("由 AIOlist 弹");
    expect(ringText({ system_rings: true })).toContain("由系统日历弹");
  });
  it("能弹但没有准时权限：说一次可能晚，按钮去系统设置；由系统弹的不说", async () => {
    const notice = vi.fn();
    const openSettings = vi.fn(async () => {});
    const on = { ...off, access: "granted" as const, exact: false };
    const source = (rings: boolean) => ({
      reminderStatus: async () => on, requestReminder: async () => on, openSettings,
      exportStatus: async () => status({ system_rings: rings }),
    }) as never;
    await afterSave(source(true), value, "", notice);
    expect(notice).not.toHaveBeenCalled();
    await afterSave(source(false), value, "", notice);
    await afterSave(source(false), value, "", notice);
    expect(notice).toHaveBeenCalledExactlyOnceWith(MAY_LATE, expect.objectContaining({ label: "准时提醒" }));
    notice.mock.calls[0][1].run();
    expect(openSettings).toHaveBeenCalledExactlyOnceWith("exact_alarm");
  });
  it("附件没存上和不会提醒合成一句", async () => {
    const texts = await run("off", partlyText(1, "附件"));
    expect(texts[texts.length - 1]).toBe(`已保存，但有 1 项附件没存上。${NOT_ON.replace("已保存。", "")}`);
  });
});
