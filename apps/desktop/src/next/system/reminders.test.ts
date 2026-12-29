import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ensureReminderPermission, NOT_ON, QUIET_MS, reminderAsk } from "./permission";
import { createReminderWatch, missedText } from "./reminders";
import type { Access, MissedReminders, ReminderStatus } from "./types";

const settle = () => new Promise((done) => setTimeout(done));

describe("错过的提醒", () => {
  it("带前两个标题，太长截断", () => {
    expect(missedText({ count: 1, titles: ["交电费"] })).toBe("错过了 1 个提醒：交电费");
    expect(missedText({ count: 2, titles: ["交电费", "取快递"] })).toBe("错过了 2 个提醒：交电费、取快递");
    expect(missedText({ count: 5, titles: ["给爸妈打电话问体检结果", "取快递", "开会"] }))
      .toBe("错过了 5 个提醒：给爸妈打电话问体检结…、取快递 等");
    expect(missedText({ count: 3, titles: [] })).toBe("错过了 3 个提醒");
  });
});

describe("启动和回到前台", () => {
  function harness(opened: string | null = null, missed: MissedReminders = { count: 0, titles: [] }) {
    const phone = { opened, missed };
    const source = {
      takeMissed: vi.fn(async () => {
        const taken = phone.missed;
        phone.missed = { count: 0, titles: [] };
        return taken;
      }),
      takeOpened: vi.fn(async () => {
        const taken = phone.opened;
        phone.opened = null;
        return taken;
      }),
      refreshReminders: vi.fn(async () => ({}) as ReminderStatus),
    };
    const [notice, open] = [vi.fn(), vi.fn()];
    return { phone, source, notice, open, watch: createReminderWatch(source, notice) };
  }

  it("错过的只说一次，回到前台才重算提醒", async () => {
    const t = harness(null, { count: 2, titles: ["交电费", "取快递"] });
    t.watch.update({ daysReady: true, open: t.open });
    t.watch.resume();
    await settle();
    expect(t.source.refreshReminders).not.toHaveBeenCalled();
    t.watch.resume();
    t.watch.resume();
    await settle();
    expect(t.notice).toHaveBeenCalledExactlyOnceWith("错过了 2 个提醒：交电费、取快递");
    expect(t.source.refreshReminders).toHaveBeenCalledTimes(2);
    expect(t.open).not.toHaveBeenCalled();
  });

  it("冷启动点特殊日的通知：列表读到之后再开，不丢也不重复", async () => {
    const t = harness("aiolist://days/day_mom");
    const early = vi.fn();
    t.watch.update({ daysReady: false, open: early });
    t.watch.resume();
    await settle();
    // 期间渲染了几次，又回到前台一次
    t.watch.update({ daysReady: false, open: early });
    t.watch.resume();
    await settle();
    expect(early).not.toHaveBeenCalled();
    t.watch.update({ daysReady: true, open: t.open });
    t.watch.update({ daysReady: true, open: t.open });
    expect(t.open).toHaveBeenCalledExactlyOnceWith("aiolist://days/day_mom");
    expect(early).not.toHaveBeenCalled();
  });

  it("待办不用等特殊日列表；开着的时候点通知也会打开", async () => {
    const t = harness("aiolist://todo/tdo_1");
    t.watch.update({ daysReady: false, open: t.open });
    t.watch.resume();
    await settle();
    expect(t.open).toHaveBeenCalledExactlyOnceWith("aiolist://todo/tdo_1");
    t.phone.opened = "aiolist://todo/tdo_2";
    t.watch.takeOpened();
    await settle();
    expect(t.open).toHaveBeenLastCalledWith("aiolist://todo/tdo_2");
  });

  it("命令失败时不影响界面，也不把内容写进日志", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const t = harness("aiolist://todo/tdo_1");
    t.source.takeMissed.mockRejectedValue("交电费");
    t.watch.update({ daysReady: true, open: t.open });
    t.watch.resume();
    await settle();
    expect(t.open).toHaveBeenCalledTimes(1);
    expect(t.notice).not.toHaveBeenCalled();
    expect(JSON.stringify(warn.mock.calls)).not.toContain("交电费");
    warn.mockRestore();
  });
});

describe("存带提醒的条目时要通知权限", () => {
  const local = new Map<string, string>();
  beforeEach(() => {
    local.clear();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => local.get(key) ?? null,
      setItem: (key: string, value: string) => void local.set(key, value),
    });
  });
  afterEach(() => void vi.unstubAllGlobals());

  function harness(access: Access, after: Access = "granted", supported = true) {
    let current = access;
    const status = (): ReminderStatus => ({ supported, access: current, exact: true, scheduled: 0, next: null });
    const source = {
      reminderStatus: vi.fn(async () => status()),
      requestReminder: vi.fn(async () => {
        current = after;
        return status();
      }),
    };
    const clock = { now: 1_800_000_000_000 };
    const notice = vi.fn();
    /** 返回结果，以及有没有弹出说明 */
    const save = async (answer = true) => {
      const result = ensureReminderPermission(source, { now: () => clock.now, notice });
      await settle();
      const asked = reminderAsk.isOpen();
      if (asked) reminderAsk.answer(answer);
      return { asked, ok: await result };
    };
    return { source, clock, notice, save };
  }

  it("先说明用途，同意后才请求；有权限以后不再问", async () => {
    const t = harness("unasked");
    const first = ensureReminderPermission(t.source, { notice: t.notice });
    await settle();
    expect(reminderAsk.isOpen()).toBe(true);
    expect(t.source.requestReminder).not.toHaveBeenCalled();
    reminderAsk.answer(true);
    expect(await first).toBe(true);
    expect(await t.save()).toEqual({ asked: false, ok: true });
    expect(t.notice).not.toHaveBeenCalled();
  });

  it("拒绝后 48 小时内不再问，只提示；过了再问", async () => {
    const t = harness("unasked", "denied");
    expect(await t.save()).toEqual({ asked: true, ok: false });
    expect(t.notice).toHaveBeenCalledExactlyOnceWith(NOT_ON);
    t.clock.now += QUIET_MS - 1;
    expect(await t.save()).toEqual({ asked: false, ok: false });
    expect(t.notice).toHaveBeenCalledTimes(2);
    expect(t.source.requestReminder).toHaveBeenCalledTimes(1);
    t.clock.now += 1;
    expect((await t.save()).asked).toBe(true);
  });

  it("在说明那一步就不同意的，也算拒绝，不去弹系统窗口", async () => {
    const t = harness("unasked");
    expect(await t.save(false)).toEqual({ asked: true, ok: false });
    expect(await t.save()).toEqual({ asked: false, ok: false });
    expect(t.source.requestReminder).not.toHaveBeenCalled();
  });

  it("系统不再弹窗时只提示；电脑上什么都不说", async () => {
    const blocked = harness("blocked");
    expect(await blocked.save()).toEqual({ asked: false, ok: false });
    expect(blocked.notice).toHaveBeenCalledWith(NOT_ON);
    const desktop = harness("unasked", "granted", false);
    expect(await desktop.save()).toEqual({ asked: false, ok: false });
    expect(desktop.notice).not.toHaveBeenCalled();
  });

  it("连着存两条只问一次；查不到权限也不抛错", async () => {
    const t = harness("unasked");
    const both = [1, 2].map(() => ensureReminderPermission(t.source, { notice: t.notice }));
    await settle();
    reminderAsk.answer(true);
    expect(await Promise.all(both)).toEqual([true, true]);
    expect(t.source.requestReminder).toHaveBeenCalledTimes(1);
    const broken = harness("unasked");
    broken.source.reminderStatus.mockRejectedValue("没有这个命令");
    expect((await broken.save()).ok).toBe(false);
    expect(broken.notice).toHaveBeenCalledWith(NOT_ON);
  });
});
