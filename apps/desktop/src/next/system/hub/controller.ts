import { currentTime } from "../../model/clock";
import { localDay } from "../../model/day";
import { showNotice } from "../../shell/Notice";
import type { SystemController } from "../controller";
import type { Exporting } from "../exporting";
import { feedOf } from "../feed";
import { SYSTEM_CALENDAR, type SystemSource } from "../types";
import { gapsOf, groupEntries, hasDetail } from "./grants";
import { forgetSynced, noteSynced } from "./synced";
import type { HubEntry } from "./types";

/** 连接前的抽屉。gap：申请过了，还差几项；again：是重新连接，连上后要同步一次 */
export interface GrantStep {
  id: string;
  stage: "ask" | "gap";
  again: boolean;
}

/** 停用、断开前要用户确认的。writing：写入还开着 */
export interface StopStep {
  id: string;
  kind: "stop" | "clear";
  writing: boolean;
}

export interface HubView {
  entries: HubEntry[] | null;
  /** 从没读出来过 */
  failed: boolean;
  busy: boolean;
  syncing: boolean;
  /** 打开着详情的那个 */
  detail: string | null;
  sheet: GrantStep | null;
  ask: StopStep | null;
}

const START: HubView = {
  entries: null, failed: false, busy: false, syncing: false, detail: null, sheet: null, ask: null,
};
const REQUEST_FAILED = "没能请求权限，再试一次";

export const entryOf = ({ entries }: Pick<HubView, "entries">, id: string | null | undefined) =>
  entries?.find((entry) => entry.id === id) ?? null;

/** 连接页、详情和授权抽屉的全部状态和流程。不依赖 React，方便测。 */
export function createHubController(
  source: SystemSource,
  { system, exporting, notice = showNotice }: {
    system: Pick<SystemController, "load" | "getSnapshot">;
    exporting: Pick<Exporting, "load" | "getSnapshot" | "dataChanged" | "sync" | "syncNow">;
    notice?: (text: string) => void;
  },
) {
  let view = START;
  let reads = 0;
  let writes = 0;
  const listeners = new Set<() => void>();
  const set = (patch: Partial<HubView>) => {
    view = { ...view, ...patch };
    listeners.forEach((listener) => listener());
  };

  /** 同一时间只做一件事，连点两下只算一次 */
  async function busy(sorry: string, run: () => Promise<void>) {
    if (view.busy) return;
    set({ busy: true });
    try {
      await run();
    } catch {
      notice(sorry);
    } finally {
      set({ busy: false });
    }
  }

  function accept(entries: HubEntry[]) {
    const detail = entries.find(({ id }) => id === view.detail);
    set({
      entries, failed: false,
      // 没连过的没有详情，留在连接页
      ...(!(detail && hasDetail(detail.phase)) && { detail: null }),
      ...(!entries.some(({ id }) => id === view.sheet?.id) && { sheet: null }),
    });
  }
  function settle(entry: HubEntry) {
    writes++;
    accept(view.entries?.map((old) => (old.id === entry.id ? entry : old)) ?? [entry]);
    return entry;
  }

  async function read(): Promise<void> {
    const mine = ++reads;
    const seen = writes;
    try {
      const entries = await source.hub();
      if (mine !== reads) return;
      // 读的途中刚申请或连接过，读到的可能是旧的
      if (seen !== writes) return read();
      accept(entries);
    } catch {
      if (mine === reads) set({ failed: view.entries === null });
    }
  }

  async function load() {
    await read();
    // 从系统设置里把差的都打开了，回来就接着连上
    const { sheet } = view;
    const entry = entryOf(view, sheet?.id);
    if (sheet?.stage === "gap" && entry && gapsOf(entry).length === 0) {
      await busy("没有连上，再试一次", () => finish(sheet.id, sheet.again));
    }
  }

  /** 连接变了：开关、写入的状态和各页的内容都要重读 */
  async function refresh() {
    await Promise.all([system.load(), exporting.load()]);
    exporting.dataChanged();
  }

  async function runSync(id: string): Promise<boolean> {
    set({ syncing: true });
    try {
      const wrote = await exporting.syncNow();
      const today = localDay(currentTime());
      const shown = system.getSnapshot().calendar?.settings.show;
      const seen = !shown || (await source.events(today, today)).state === "on";
      feedOf(source).refresh();
      await Promise.all([system.load(), read()]);
      const { state, paused } = exporting.getSnapshot().status ?? {};
      const ok = wrote && seen && !paused && (!state || ["on", "off", "mobile_only"].includes(state));
      if (ok) noteSynced(id);
      return ok;
    } catch {
      return false;
    } finally {
      set({ syncing: false });
    }
  }

  async function finish(id: string, again: boolean) {
    const { name } = settle(await source.connect(id));
    set({ sheet: null });
    await refresh();
    if (!again) return notice(`已连接${name}`);
    notice((await runSync(id)) ? "已重新连接" : "已重新连接，但没有同步成");
  }

  async function openSettings() {
    await source.openSettings("app").catch(() => notice("系统设置没有打开"));
  }

  /** 权限拿齐了，之前停下的写入接着做 */
  async function request(id: string): Promise<HubEntry> {
    const entry = settle(await source.requestConnector(id));
    if (entry.phase === "connected" && gapsOf(entry).length === 0) {
      await refresh();
      exporting.sync();
    }
    return entry;
  }

  async function halt(id: string, clear: boolean) {
    const { name } = settle(await source.stop(id, clear));
    // 旧内容不能再出现
    feedOf(source).clear();
    if (clear) {
      forgetSynced(id);
      set({ detail: null });
    }
    await refresh();
    notice(clear ? `已断开${name}` : "已停用，数据都保留着");
  }

  /** 弹确认之前先读一次，写清楚现在有几条 */
  const prepare = (id: string, kind: StopStep["kind"]) =>
    busy(kind === "stop" ? "没有停用成，再试一次" : "没有清除成，再试一次", async () => {
      await Promise.all([read(), exporting.load()]);
      const state = exporting.getSnapshot().status?.state;
      const writing = id === SYSTEM_CALENDAR && state !== "off" && state !== "mobile_only";
      if (kind === "stop" && !writing) return halt(id, false);
      set({ ask: { id, kind, writing } });
    });

  const reconnect = (id: string) =>
    busy(REQUEST_FAILED, async () => {
      const entry = await request(id);
      if (gapsOf(entry).length > 0) return set({ sheet: { id, stage: "gap", again: true } });
      await finish(id, true);
    });

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    getSnapshot: () => view,
    load,

    /** 列表还没读到时先记下，读到以后没连过的不会打开 */
    openDetail(id: string) {
      const entry = entryOf(view, id);
      if (!entry || hasDetail(entry.phase)) set({ detail: id });
    },
    closeDetail: () => set({ detail: null, ask: null }),

    /** 列表里的「连接」和「重新连接」。停用过又不缺授权的直接连，不弹抽屉 */
    start(id: string) {
      const entry = entryOf(view, id);
      if (!entry || view.busy) return Promise.resolve();
      const again = entry.phase === "paused";
      if (again && gapsOf(entry).length === 0) return reconnect(id);
      set({ sheet: { id, stage: "ask", again } });
      return Promise.resolve();
    },
    closeSheet: () => set({ sheet: null }),
    /** 抽屉的主按钮：没申请过、还能弹窗的就申请；都不再弹窗的去系统设置 */
    grant() {
      const { sheet } = view;
      const entry = entryOf(view, sheet?.id);
      if (!sheet || !entry) return Promise.resolve();
      return busy(REQUEST_FAILED, async () => {
        const gaps = gapsOf(entry);
        if (sheet.stage === "gap" && gaps.length > 0 && gaps.every(({ access }) => access === "blocked")) {
          return openSettings();
        }
        const next = gaps.length > 0 ? await request(sheet.id) : entry;
        // 等系统弹窗的时候把抽屉关了，就不连了
        if (view.sheet?.id !== sheet.id) return;
        if (gapsOf(next).length > 0) return set({ sheet: { ...sheet, stage: "gap" } });
        await finish(sheet.id, sheet.again).catch(() => notice("没有连上，再试一次"));
      });
    },
    /** 必需的都有了，先连上 */
    connectPartly() {
      const { sheet } = view;
      const entry = entryOf(view, sheet?.id);
      if (!sheet || !entry || gapsOf(entry).some(({ required }) => required)) return Promise.resolve();
      return busy("没有连上，再试一次", () => finish(sheet.id, sheet.again));
    },

    /** 已连接的里面有缺口的挨个申请 */
    openAll() {
      const short = groupEntries(view.entries ?? []).connected.filter((entry) => gapsOf(entry).length > 0);
      if (short.length === 0) return Promise.resolve();
      return busy(REQUEST_FAILED, async () => {
        let stuck = false;
        for (const entry of short) {
          // 刚在弹窗里拒绝的不接着跳走，只管本来就不再弹窗的
          const before = gapsOf(entry).filter(({ access }) => access === "blocked").map(({ id }) => id);
          stuck = gapsOf(await request(entry.id)).some(({ id }) => before.includes(id)) || stuck;
        }
        if (!stuck) return;
        notice("请在系统设置里打开");
        await openSettings();
      });
    },
    /** 详情里某一项的「去开启」 */
    openGrant(id: string, grant: string) {
      const found = entryOf(view, id)?.grants.find((item) => item.id === grant);
      if (!found || found.access === "granted") return Promise.resolve();
      return busy(REQUEST_FAILED, async () => {
        if (found.access === "blocked") await openSettings();
        else await request(id);
      });
    },

    syncNow: (id: string) => busy("没有同步成，再试一次", async () => {
      if (!(await runSync(id))) notice("没有同步成，再试一次");
    }),
    reconnect,
    askStop: (id: string) => prepare(id, "stop"),
    askClear: (id: string) => prepare(id, "clear"),
    cancelAsk: () => set({ ask: null }),
    confirmAsk() {
      const { ask } = view;
      if (!ask || view.busy) return Promise.resolve();
      set({ ask: null });
      const clear = ask.kind === "clear";
      const sorry = clear && ask.writing ? "没有清除成，系统日历读不到时只能停用"
        : clear ? "没有断开成，再试一次" : "没有停用成，再试一次";
      return busy(sorry, () => halt(ask.id, clear));
    },
  };
}

export type HubController = ReturnType<typeof createHubController>;
