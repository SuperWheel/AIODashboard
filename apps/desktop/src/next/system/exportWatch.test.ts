import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SETTLE_MS, START_MS, watchExporting } from "./exportWatch";
import { CALENDAR_CHANGED } from "./feed";

function setup() {
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible" as DocumentVisibilityState });
  const win = new EventTarget();
  const sync = vi.fn(async () => {});
  const stop = watchExporting({ sync }, doc, win);
  const show = (state: DocumentVisibilityState) => {
    doc.visibilityState = state;
    doc.dispatchEvent(new Event("visibilitychange"));
  };
  return { win, sync, stop, show };
}

describe("什么时候比对系统日历", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("启动时不马上查，等首页读完", () => {
    const t = setup();
    vi.advanceTimersByTime(START_MS - 1);
    expect(t.sync).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(t.sync).toHaveBeenCalledTimes(1);
  });

  it("系统日历连着通知几下，停下来 1 秒后只查一次", () => {
    const t = setup();
    vi.advanceTimersByTime(START_MS);
    t.sync.mockClear();
    for (let i = 0; i < 3; i++) {
      t.win.dispatchEvent(new Event(CALENDAR_CHANGED));
      vi.advanceTimersByTime(SETTLE_MS - 1);
    }
    expect(t.sync).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(t.sync).toHaveBeenCalledTimes(1);
  });

  it("在后台不查，回到前台查一次；解绑后不再查", () => {
    const t = setup();
    vi.advanceTimersByTime(START_MS);
    t.sync.mockClear();
    t.show("hidden");
    t.win.dispatchEvent(new Event(CALENDAR_CHANGED));
    vi.advanceTimersByTime(5000);
    expect(t.sync).not.toHaveBeenCalled();
    t.show("visible");
    vi.advanceTimersByTime(0);
    expect(t.sync).toHaveBeenCalledTimes(1);
    t.stop();
    t.win.dispatchEvent(new Event(CALENDAR_CHANGED));
    vi.advanceTimersByTime(5000);
    expect(t.sync).toHaveBeenCalledTimes(1);
  });
});
