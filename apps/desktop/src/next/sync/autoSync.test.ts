import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SyncConfig, SyncStatus } from "../settings/types";
import { afterWrites, createAutoSync, watchForeground, TICK_MS, WRITE_DELAY_MS } from "./autoSync";

const status = (patch: Partial<SyncStatus> = {}): SyncStatus => ({
  pending_count: 0, cursor: 0, last_success_at: null, last_error: null, ...patch,
});

function harness({ hold = false } = {}) {
  const server = {
    config: { url: "https://sync.example.com", token_set: true } as SyncConfig,
    status: status(),
    offline: false,
  };
  const waiting: (() => void)[] = [];
  const backend = {
    syncConfig: vi.fn(async () => server.config),
    syncStatus: vi.fn(async () => server.status),
    syncNow: vi.fn(async () => {
      if (hold) await new Promise<void>((done) => waiting.push(done));
      if (server.offline) throw "无法连接同步服务或发生重定向";
      return server.status;
    }),
  };
  const sync = createAutoSync(backend);
  const changed = vi.fn();
  const statuses = vi.fn();
  sync.onChanged(changed);
  sync.onStatus(statuses);
  /** 让正在跑的那次结束 */
  const release = async () => {
    waiting.shift()?.();
    await flush();
  };
  return { server, backend, sync, changed, statuses, release, runs: () => backend.syncNow.mock.calls.length };
}

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const flush = () => pass(0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("触发时机", () => {
  it("启动时同步一次，之后前台每 30 秒一次", async () => {
    const t = harness();
    t.sync.setForeground(true);
    await flush();
    expect(t.runs()).toBe(1);
    await pass(TICK_MS - 1);
    expect(t.runs()).toBe(1);
    await pass(1);
    expect(t.runs()).toBe(2);
    await pass(TICK_MS);
    expect(t.runs()).toBe(3);
  });

  it("退到后台停掉定时，回到前台马上同步一次", async () => {
    const t = harness();
    t.sync.setForeground(true);
    await flush();
    t.sync.setForeground(false);
    await pass(TICK_MS * 10);
    expect(t.runs()).toBe(1);
    t.sync.setForeground(true);
    await flush();
    expect(t.runs()).toBe(2);
    await pass(TICK_MS);
    expect(t.runs()).toBe(3);
  });

  it("没有配置地址或令牌时不同步，配好后自己开始", async () => {
    const t = harness();
    t.server.config = { url: null, token_set: false };
    t.sync.setForeground(true);
    t.sync.noteWrite();
    await pass(TICK_MS * 3);
    t.server.config = { url: "https://sync.example.com", token_set: false };
    await pass(TICK_MS * 3);
    expect(t.runs()).toBe(0);
    t.server.config = { url: "https://sync.example.com", token_set: true };
    t.sync.configChanged();
    await flush();
    expect(t.runs()).toBe(1);
  });
});

describe("本地写入后的防抖", () => {
  it("连续写入只在停下来以后同步一次", async () => {
    const t = harness();
    t.sync.setForeground(true);
    await flush();
    for (let i = 0; i < 5; i++) {
      t.sync.noteWrite();
      await pass(WRITE_DELAY_MS - 1);
    }
    expect(t.runs()).toBe(1);
    await pass(1);
    expect(t.runs()).toBe(2);
    await pass(WRITE_DELAY_MS * 2);
    expect(t.runs()).toBe(2);
  });

  it("写完马上退到后台，不等防抖，先送出去", async () => {
    const t = harness();
    t.sync.setForeground(true);
    await flush();
    t.sync.noteWrite();
    t.sync.setForeground(false);
    await flush();
    expect(t.runs()).toBe(2);
    await pass(TICK_MS * 3);
    expect(t.runs()).toBe(2);
  });

  it("同步途中的写入，等这次结束后补一次", async () => {
    const t = harness({ hold: true });
    t.sync.setForeground(true);
    await flush();
    t.sync.noteWrite();
    await pass(WRITE_DELAY_MS * 3);
    expect(t.runs()).toBe(1);
    await t.release();
    await pass(WRITE_DELAY_MS);
    expect(t.runs()).toBe(2);
  });

  it("只有写成功才算写入", async () => {
    const wrote = vi.fn();
    const calls: unknown[][] = [];
    const source = afterWrites({
      read: async (id: string) => `读到 ${id}`,
      save: async (id: string, done: boolean) => {
        calls.push([id, done]);
        if (!done) throw new Error("没存上");
        return id;
      },
    }, ["save"], wrote);
    expect(await source.read("a")).toBe("读到 a");
    expect(wrote).not.toHaveBeenCalled();
    expect(await source.save("a", true)).toBe("a");
    expect(wrote).toHaveBeenCalledTimes(1);
    await expect(source.save("b", false)).rejects.toThrow("没存上");
    expect(wrote).toHaveBeenCalledTimes(1);
    expect(calls).toEqual([["a", true], ["b", false]]);
  });
});

describe("同一时间只有一次", () => {
  it("上一次还没结束，定时和回到前台都跳过", async () => {
    const t = harness({ hold: true });
    t.sync.setForeground(true);
    await flush();
    await pass(TICK_MS * 2);
    t.sync.setForeground(false);
    t.sync.setForeground(true);
    await flush();
    expect(t.runs()).toBe(1);
    await t.release();
    await pass(TICK_MS);
    expect(t.runs()).toBe(2);
  });

  it("手动同步排在自动的后面，结果和报错都交给点按钮的人", async () => {
    const t = harness({ hold: true });
    t.sync.setForeground(true);
    await flush();
    t.server.status = status({ last_success_at: "2026-12-29T00:00:00Z" });
    const manual = t.sync.run();
    await flush();
    expect(t.runs()).toBe(1);
    await t.release();
    expect(t.runs()).toBe(2);
    await t.release();
    expect(await manual).toBe(t.server.status);

    t.server.offline = true;
    const failed = expect(t.sync.run()).rejects.toBe("无法连接同步服务或发生重定向");
    await flush();
    await t.release();
    await failed;
  });

  it("自动的那次失败，不连累排在后面的手动同步", async () => {
    const t = harness({ hold: true });
    t.server.offline = true;
    t.sync.setForeground(true);
    await flush();
    const manual = t.sync.run();
    await t.release();
    t.server.offline = false;
    await t.release();
    expect(await manual).toBe(t.server.status);
  });
});

describe("失败退避", () => {
  it("间隔逐次翻倍，最长 5 分钟，成功后恢复 30 秒", async () => {
    const t = harness();
    t.server.offline = true;
    t.sync.setForeground(true);
    await flush();
    for (const [i, wait] of [60_000, 120_000, 240_000, 300_000, 300_000].entries()) {
      await pass(wait - 1);
      expect(t.runs()).toBe(i + 1);
      await pass(1);
      expect(t.runs()).toBe(i + 2);
    }
    t.server.offline = false;
    await pass(300_000);
    expect(t.runs()).toBe(7);
    await pass(TICK_MS);
    expect(t.runs()).toBe(8);
  });

  it("退避期间的写入等下一次重试一起送", async () => {
    const t = harness();
    t.server.offline = true;
    t.sync.setForeground(true);
    await flush();
    t.sync.noteWrite();
    await pass(59_999);
    expect(t.runs()).toBe(1);
    await pass(1);
    expect(t.runs()).toBe(2);
  });

  it("从后台回来不等退避，换了服务器也不等", async () => {
    const t = harness();
    t.server.offline = true;
    t.sync.setForeground(true);
    await flush();
    t.sync.setForeground(false);
    t.sync.setForeground(true);
    await flush();
    expect(t.runs()).toBe(2);
    t.sync.configChanged();
    await flush();
    expect(t.runs()).toBe(3);
  });

  it("窗口重新得到焦点会同步，但退避期间不会", async () => {
    const t = harness();
    t.sync.setForeground(true);
    await flush();
    t.sync.poke();
    await flush();
    expect(t.runs()).toBe(2);
    t.server.offline = true;
    t.sync.poke();
    await flush();
    t.sync.poke();
    await flush();
    expect(t.runs()).toBe(3);
  });

  it("本地状态读不出来也按失败处理，不会往外抛", async () => {
    const t = harness();
    t.backend.syncConfig.mockRejectedValue("没有这个命令");
    t.sync.setForeground(true);
    await pass(59_999);
    expect(t.backend.syncConfig).toHaveBeenCalledTimes(1);
    await pass(1);
    expect(t.backend.syncConfig).toHaveBeenCalledTimes(2);
    expect(t.runs()).toBe(0);
  });
});

describe("同步回来以后", () => {
  it("游标动了才通知页面重新读取", async () => {
    const t = harness();
    t.server.status = status({ cursor: 7 });
    t.sync.setForeground(true);
    await flush();
    expect(t.changed).not.toHaveBeenCalled();
    t.server.status = status({ cursor: 9 });
    await pass(TICK_MS);
    expect(t.changed).toHaveBeenCalledTimes(1);
    await pass(TICK_MS);
    expect(t.changed).toHaveBeenCalledTimes(1);
  });

  it("第一次同步就拉到变化，也通知", async () => {
    const t = harness();
    t.backend.syncNow.mockImplementation(async () => (t.server.status = status({ cursor: 3 })));
    t.sync.setForeground(true);
    await flush();
    expect(t.changed).toHaveBeenCalledTimes(1);
  });

  it("中途失败但已经拉到一部分，照样通知；补齐图片的那次也通知", async () => {
    const t = harness();
    t.sync.setForeground(true);
    await flush();
    t.server.status = status({ cursor: 4, last_error: "部分图片尚未上传，请稍后重试" });
    t.server.offline = true;
    await pass(TICK_MS);
    expect(t.changed).toHaveBeenCalledTimes(1);
    t.server.offline = false;
    await pass(60_000);
    expect(t.changed).toHaveBeenCalledTimes(2);
  });

  it("同步成功但缺图：报错出现、换内容、消失各通知一次，不变时不通知", async () => {
    const t = harness();
    t.server.status = status({ cursor: 5 });
    t.sync.setForeground(true);
    await flush();
    expect(t.changed).not.toHaveBeenCalled();
    const errors = ["部分图片尚未上传，请稍后重试", "还差一张图片", null];
    for (const [i, last_error] of errors.entries()) {
      t.server.status = status({ cursor: 5, last_error });
      await pass(TICK_MS);
      expect(t.changed).toHaveBeenCalledTimes(i + 1);
      await pass(TICK_MS * 3);
      expect(t.changed).toHaveBeenCalledTimes(i + 1);
    }
  });

  it("启动前就缺图：第一次同步还缺就不通知，补齐了才通知", async () => {
    const missing = status({ cursor: 5, last_error: "部分图片尚未上传，请稍后重试" });
    const still = harness();
    still.server.status = missing;
    still.sync.setForeground(true);
    await flush();
    expect(still.runs()).toBe(1);
    expect(still.changed).not.toHaveBeenCalled();

    const filled = harness();
    filled.server.status = missing;
    filled.backend.syncNow.mockImplementation(async () => (filled.server.status = status({ cursor: 5 })));
    filled.sync.setForeground(true);
    await flush();
    expect(filled.changed).toHaveBeenCalledTimes(1);
  });

  it("连续失败且报错相同，只在第一次通知", async () => {
    const t = harness();
    t.sync.setForeground(true);
    await flush();
    t.server.offline = true;
    t.server.status = status({ last_error: "无法连接同步服务或发生重定向" });
    await pass(TICK_MS);
    expect(t.changed).toHaveBeenCalledTimes(1);
    await pass(60_000);
    expect(t.runs()).toBe(3);
    expect(t.changed).toHaveBeenCalledTimes(1);
  });

  it("每次结束都报告状态，失败也报告", async () => {
    const t = harness();
    t.sync.setForeground(true);
    await flush();
    expect(t.statuses).toHaveBeenLastCalledWith(t.server.status);
    t.server.offline = true;
    t.server.status = status({ last_error: "无法连接同步服务或发生重定向" });
    await pass(TICK_MS);
    expect(t.statuses).toHaveBeenLastCalledWith(t.server.status);
    expect(t.statuses).toHaveBeenCalledTimes(2);
  });

  it("取消订阅后不再收到", async () => {
    const t = harness();
    const late = vi.fn();
    t.sync.onStatus(late)();
    t.sync.setForeground(true);
    await flush();
    expect(late).not.toHaveBeenCalled();
  });
});

describe("前后台事件", () => {
  it("可见性决定前后台，焦点只补一次，解绑时按退到后台处理", () => {
    const doc = Object.assign(new EventTarget(), { visibilityState: "visible" as DocumentVisibilityState });
    const win = new EventTarget();
    const sync = { setForeground: vi.fn(), poke: vi.fn() };
    const stop = watchForeground(sync, doc, win);
    expect(sync.setForeground.mock.calls).toEqual([[true]]);
    doc.visibilityState = "hidden";
    doc.dispatchEvent(new Event("visibilitychange"));
    doc.visibilityState = "visible";
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(sync.setForeground.mock.calls).toEqual([[true], [false], [true]]);
    win.dispatchEvent(new Event("focus"));
    expect(sync.poke).toHaveBeenCalledTimes(1);
    stop();
    expect(sync.setForeground).toHaveBeenLastCalledWith(false);
    win.dispatchEvent(new Event("focus"));
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(sync.poke).toHaveBeenCalledTimes(1);
    expect(sync.setForeground).toHaveBeenCalledTimes(4);
  });
});
