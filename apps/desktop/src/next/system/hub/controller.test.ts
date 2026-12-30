import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSystemController } from "../controller";
import { createExporting } from "../exporting";
import { feedOf } from "../feed";
import { createSampleSystemSource, type Scenario } from "../sample";
import type { ExportScenario } from "../sampleExport";
import type { SystemSource } from "../types";
import { createHubController, entryOf } from "./controller";
import { syncedAt } from "./synced";
import type { Grant, HubEntry } from "./types";

const ID = "system_calendar";

beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  });
});

async function open(scenario: Scenario, patch: Partial<SystemSource> = {}, writing: ExportScenario = "off") {
  const source = { ...createSampleSystemSource(scenario, writing), ...patch };
  for (const key of ["requestConnector", "connect", "stop", "openSettings", "syncExport"] as const) vi.spyOn(source, key);
  const notice = vi.fn();
  const system = createSystemController(source, notice);
  const exporting = createExporting(source, notice);
  const changed = vi.fn();
  exporting.onChanged(changed);
  const hub = createHubController(source, { system, exporting, notice });
  await Promise.all([system.load(), exporting.load(), hub.load()]);
  return { source, system, exporting, hub, notice, changed, view: hub.getSnapshot, entry: () => entryOf(hub.getSnapshot(), ID)! };
}

describe("连接", () => {
  it("一次办完：申请、连上、关抽屉、提示，各页重读", async () => {
    const t = await open("off");
    await t.hub.start(ID);
    expect(t.view().sheet).toEqual({ id: ID, stage: "ask", again: false });
    expect(t.source.requestConnector).not.toHaveBeenCalled();
    await t.hub.grant();
    expect(t.source.requestConnector).toHaveBeenCalledExactlyOnceWith(ID);
    expect(t.source.connect).toHaveBeenCalledExactlyOnceWith(ID);
    expect(t.view()).toMatchObject({ sheet: null, busy: false });
    expect(t.entry().phase).toBe("connected");
    expect(t.system.getSnapshot().calendar?.settings.show).toBe(true);
    expect(t.notice).toHaveBeenCalledExactlyOnceWith("已连接系统日历");
    expect(t.changed).toHaveBeenCalled();
  });

  it("连点两下只办一次", async () => {
    const t = await open("off");
    await t.hub.start(ID);
    await Promise.all([t.hub.grant(), t.hub.grant()]);
    expect(t.source.requestConnector).toHaveBeenCalledTimes(1);
    expect(t.source.connect).toHaveBeenCalledTimes(1);
  });

  it("被拒停在还差几项；能再问就再问，不再弹窗去系统设置；回来全开了自动连上", async () => {
    const t = await open("denied");
    await t.hub.start(ID);
    await t.hub.grant();
    expect(t.view().sheet?.stage).toBe("gap");
    expect(t.source.connect).not.toHaveBeenCalled();
    await t.hub.load();
    expect(t.view().sheet?.stage).toBe("gap");

    await t.hub.grant();
    expect(t.source.requestConnector).toHaveBeenCalledTimes(2);
    expect(t.source.openSettings).not.toHaveBeenCalled();
    await t.hub.grant();
    expect(t.source.requestConnector).toHaveBeenCalledTimes(2);
    expect(t.source.openSettings).toHaveBeenCalledExactlyOnceWith("app");

    await t.hub.load();
    expect(t.source.connect).toHaveBeenCalledTimes(1);
    expect(t.view().sheet).toBeNull();
    expect(t.notice).toHaveBeenLastCalledWith("已连接系统日历");
  });

  it("只差非必需的可以先只读连接；差必需的不行", async () => {
    const base = createSampleSystemSource("on");
    const [real] = await base.hub();
    const at = (read: Grant["access"], write: Grant["access"]): HubEntry =>
      ({ ...real, phase: "available", grants: real.grants.map((g) => ({ ...g, access: g.id === "read" ? read : write })) });
    let now = at("denied", "denied");
    const t = await open("on", {
      hub: async () => [now], requestConnector: async () => now,
      connect: async () => (now = { ...now, phase: "connected" }),
    });
    await t.hub.start(ID);
    await t.hub.grant();
    await t.hub.connectPartly();
    expect(t.source.connect).not.toHaveBeenCalled();
    now = at("granted", "denied");
    await t.hub.load();
    await t.hub.connectPartly();
    expect(t.source.connect).toHaveBeenCalledTimes(1);
    expect(t.entry().phase).toBe("connected");
  });

  it("等系统弹窗时关了抽屉就不连", async () => {
    const t = await open("off");
    await t.hub.start(ID);
    const going = t.hub.grant();
    t.hub.closeSheet();
    await going;
    expect(t.source.connect).not.toHaveBeenCalled();
    expect(t.entry().phase).toBe("available");
  });

  it("申请或连接失败时说一声，抽屉留着", async () => {
    const down = async () => { throw new Error(); };
    const ask = await open("off", { requestConnector: down });
    await ask.hub.start(ID);
    await ask.hub.grant();
    expect(ask.notice).toHaveBeenCalledWith("没能请求权限，再试一次");
    const link = await open("off", { connect: down });
    await link.hub.start(ID);
    await link.hub.grant();
    expect(link.notice).toHaveBeenCalledWith("没有连上，再试一次");
    for (const t of [ask, link]) expect(t.view()).toMatchObject({ busy: false, sheet: { id: ID } });
  });
});

describe("一键开启", () => {
  it("有缺口的已连接挨个申请；还有不再弹窗的就去系统设置", async () => {
    const [real] = await createSampleSystemSource("on").hub();
    const of = (id: string, access: Grant["access"], phase: HubEntry["phase"] = "connected"): HubEntry =>
      ({ ...real, id, phase, grants: [{ ...real.grants[1], access }] });
    const asked: string[] = [];
    const t = await open("on", {
      hub: async () => [of("a", "denied"), of("b", "granted"), of("c", "blocked"), of("d", "denied", "available")],
      requestConnector: async (id) => {
        asked.push(id);
        return of(id, id === "a" ? "granted" : "blocked");
      },
    });
    await t.hub.openAll();
    expect(asked).toEqual(["a", "c"]);
    expect(t.notice).toHaveBeenCalledExactlyOnceWith("请在系统设置里打开");
    expect(t.source.openSettings).toHaveBeenCalledExactlyOnceWith("app");
  });

  it("刚在弹窗里拒绝的留在这一页，不跳去系统设置", async () => {
    const [real] = await createSampleSystemSource("on").hub();
    const of = (access: Grant["access"]): HubEntry =>
      ({ ...real, phase: "connected", grants: [{ ...real.grants[1], access }] });
    const t = await open("on", { hub: async () => [of("denied")], requestConnector: async () => of("blocked") });
    await t.hub.openAll();
    expect(t.source.openSettings).not.toHaveBeenCalled();
    expect(t.notice).not.toHaveBeenCalled();
    // 再点一次，已经不再弹窗了
    await t.hub.openAll();
    expect(t.source.openSettings).toHaveBeenCalledExactlyOnceWith("app");
  });

  it("都打开了就不去系统设置；之前停下的写入接着做", async () => {
    const t = await open("readonly");
    await t.hub.openAll();
    expect(t.entry().grants.every(({ access }) => access === "granted")).toBe(true);
    expect(t.source.openSettings).not.toHaveBeenCalled();
    expect(t.source.syncExport).toHaveBeenCalled();
  });

  it("详情里单独一项：能问的申请，不再弹窗的去系统设置", async () => {
    const soft = await open("readonly");
    await soft.hub.openGrant(ID, "write");
    expect(soft.source.requestConnector).toHaveBeenCalledTimes(1);
    const hard = await open("write_blocked");
    await hard.hub.openGrant(ID, "write");
    expect(hard.source.requestConnector).not.toHaveBeenCalled();
    expect(hard.source.openSettings).toHaveBeenCalledExactlyOnceWith("app");
  });
});

describe("立即同步", () => {
  it("成功后记下时间", async () => {
    const t = await open("on");
    expect(syncedAt(ID)).toBeNull();
    const going = t.hub.syncNow(ID);
    expect(t.view()).toMatchObject({ syncing: true, busy: true });
    await going;
    expect(t.view().syncing).toBe(false);
    expect(syncedAt(ID)).not.toBeNull();
    expect(t.notice).not.toHaveBeenCalled();
  });

  it("写入没成或系统日程读不到，都算没同步成", async () => {
    for (const t of [
      await open("on", { syncExport: async () => { throw new Error(); } }),
      await open("error"),
    ]) {
      await t.hub.syncNow(ID);
      expect(t.notice).toHaveBeenCalledExactlyOnceWith("没有同步成，再试一次");
      expect(syncedAt(ID)).toBeNull();
    }
  });
});

describe("只开了读入特殊日", () => {
  it("同步成了才记时间；读不出来算没同步成", async () => {
    const good = await open("on", {}, "days");
    await good.hub.syncNow(ID);
    expect(syncedAt(ID)).not.toBeNull();
    expect(good.notice).not.toHaveBeenCalledWith("没有同步成，再试一次");
    localStorage.removeItem(`aio-next-synced:${ID}`);
    const status = { ...await good.source.exportStatus(), paused: "unavailable" as const };
    const bad = await open("on", {
      exportStatus: async () => status, syncExport: async () => ({ deleted: [], changed: false, status }),
    }, "days");
    await bad.hub.syncNow(ID);
    expect(bad.notice).toHaveBeenLastCalledWith("没有同步成，再试一次");
    expect(syncedAt(ID)).toBeNull();
  });
});

describe("停用、重新连接、断开", () => {
  it("写入没开：直接停用，日历页留着的内容清掉", async () => {
    const t = await open("on");
    const clear = vi.spyOn(feedOf(t.source), "clear");
    await t.hub.askStop(ID);
    expect(t.view().ask).toBeNull();
    expect(t.source.stop).toHaveBeenCalledExactlyOnceWith(ID, false);
    expect(t.entry().phase).toBe("paused");
    expect(clear).toHaveBeenCalled();
    expect(t.system.getSnapshot().calendar?.settings.show).toBe(false);
    expect(t.notice).toHaveBeenLastCalledWith("已停用，数据都保留着");
  });

  it("写入开着：先问；取消就什么都不做", async () => {
    const t = await open("on", {}, "on");
    await t.hub.askStop(ID);
    expect(t.view().ask).toEqual({ id: ID, kind: "stop", writing: true });
    t.hub.cancelAsk();
    await t.hub.confirmAsk();
    expect(t.source.stop).not.toHaveBeenCalled();
    await t.hub.askStop(ID);
    await t.hub.confirmAsk();
    expect(t.source.stop).toHaveBeenCalledExactlyOnceWith(ID, false);
    expect(t.exporting.getSnapshot().status?.state).toBe("off");
  });

  it("重新连接：不缺授权直接连，不弹抽屉，连上同步一次", async () => {
    const t = await open("paused");
    await t.hub.start(ID);
    expect(t.view().sheet).toBeNull();
    expect(t.source.connect).toHaveBeenCalledTimes(1);
    expect(t.source.syncExport).toHaveBeenCalled();
    expect(t.system.getSnapshot().calendar?.settings.calendars).toEqual(["11", "12", "13"]);
    expect(t.notice).toHaveBeenLastCalledWith("已重新连接");
  });

  it("重新连接时还差授权，打开还差几项", async () => {
    const t = await open("write_blocked");
    await t.hub.reconnect(ID);
    expect(t.view().sheet).toEqual({ id: ID, stage: "gap", again: true });
    expect(t.source.connect).not.toHaveBeenCalled();
  });

  it("断开并清除：确认后才做，回到连接页", async () => {
    const t = await open("on", {}, "on");
    t.hub.openDetail(ID);
    await t.hub.syncNow(ID);
    await t.hub.askClear(ID);
    expect(t.view().ask).toEqual({ id: ID, kind: "clear", writing: true });
    expect(t.source.stop).not.toHaveBeenCalled();
    await t.hub.confirmAsk();
    expect(t.source.stop).toHaveBeenCalledExactlyOnceWith(ID, true);
    expect(t.view().detail).toBeNull();
    expect(t.entry()).toMatchObject({ phase: "available", written: 0 });
    expect(syncedAt(ID)).toBeNull();
  });

  it("没有清除成：留在详情，连接还在", async () => {
    const t = await open("on", { stop: async () => { throw new Error(); } }, "on");
    t.hub.openDetail(ID);
    await t.hub.askClear(ID);
    await t.hub.confirmAsk();
    expect(t.notice).toHaveBeenLastCalledWith("没有清除成，系统日历读不到时只能停用");
    expect(t.view()).toMatchObject({ detail: ID, busy: false });
    expect(t.entry().phase).toBe("connected");
  });
});

describe("读", () => {
  it("没连过的没有详情；读之前先记下要开的，读到再定", async () => {
    const t = await open("off");
    t.hub.openDetail(ID);
    expect(t.view().detail).toBeNull();
    for (const [scenario, want] of [["on", ID], ["off", null]] as const) {
      const source = createSampleSystemSource(scenario);
      const hub = createHubController(source, { system: t.system, exporting: t.exporting, notice: t.notice });
      hub.openDetail(ID);
      await hub.load();
      expect(hub.getSnapshot().detail).toBe(want);
    }
  });

  it("读的途中连上了，不会被读到的旧值盖回去", async () => {
    const t = await open("off");
    const old = await t.source.hub();
    const usual = t.source.hub;
    let release = () => {};
    t.source.hub = async () => {
      t.source.hub = usual;
      await new Promise<void>((done) => { release = done; });
      return old;
    };
    const loading = t.hub.load();
    await t.hub.start(ID);
    await t.hub.grant();
    release();
    await loading;
    expect(t.entry().phase).toBe("connected");
  });

  it("从没读出来过才算失败", async () => {
    const down = async () => { throw new Error(); };
    expect((await open("on", { hub: down })).view()).toMatchObject({ failed: true, entries: null });
    const t = await open("on");
    t.source.hub = down;
    await t.hub.load();
    expect(t.view().failed).toBe(false);
  });
});
