import { singleFlight } from "../home/singleFlight";
import { addDays } from "../model/day";
import { eventsByDay } from "./events";
import { noteSynced } from "./hub/synced";
import {
  MAX_RANGE_DAYS, SYSTEM_CALENDAR, type ConnectorState, type SystemEvent, type SystemSource,
} from "./types";

/** 系统一次改动会连着通知好几下，回到前台也会同时来两个事件，攒一会儿只读一次 */
export const MERGE_MS = 250;
export const CALENDAR_CHANGED = "aio-calendar-changed";

export interface EventFeedView {
  /** 还没读到为 null */
  state: ConnectorState | null;
  byDay: ReadonlyMap<string, SystemEvent[]>;
  /** 最近一次没读成，byDay 是上一次的内容 */
  failed: boolean;
}

/** 没读成时清单里的一句话 */
export function staleText({ failed, byDay }: Pick<EventFeedView, "failed" | "byDay">): string {
  if (!failed) return "";
  return byDay.size > 0 ? "系统日程没有读出来，显示的是上次的内容" : "系统日程没有读出来";
}

const EMPTY: ReadonlyMap<string, SystemEvent[]> = new Map();
const NOTHING: EventFeedView = { state: null, byDay: EMPTY, failed: false };
/** 出错时照样去读一次，读得到就恢复 */
const READABLE: readonly ConnectorState[] = ["on", "error"];

/** 把长范围切成后端收得下的几段。 */
export function splitRange(from: string, to: string): [string, string][] {
  const parts: [string, string][] = [];
  for (let start = from; start <= to; start = addDays(start, MAX_RANGE_DAYS)) {
    const end = addDays(start, MAX_RANGE_DAYS - 1);
    parts.push([start, end < to ? end : to]);
  }
  return parts;
}

/** 系统日程只存在这里的内存中，不落盘、不进日志。 */
export function createEventFeed(source: Pick<SystemSource, "connectors" | "events">) {
  let view = NOTHING;
  let range: { from: string; to: string } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  const show = (next: EventFeedView) => {
    view = next;
    listeners.forEach((listener) => listener());
  };

  const read = singleFlight(async () => {
    const asked = range;
    if (!asked) return;
    try {
      const connector = (await source.connectors()).find(({ id }) => id === SYSTEM_CALENDAR);
      let state = connector?.state ?? "unsupported";
      const events = new Map<string, SystemEvent>();
      if (READABLE.includes(state)) {
        const parts = await Promise.all(
          splitRange(asked.from, asked.to).map(([from, to]) => source.events(from, to)),
        );
        state = parts.find((part) => part.state !== "on")?.state ?? "on";
        for (const event of parts.flatMap((part) => part.events)) events.set(event.key, event);
      }
      // 读的途中换了月份或清空过，后面还有一次
      if (range !== asked) return;
      if (state === "error") show({ ...view, state, failed: true });
      else {
        show({
          state,
          byDay: state === "on" ? eventsByDay([...events.values()], asked.from, asked.to) : EMPTY,
          failed: false,
        });
        if (state === "on") noteSynced();
      }
    } catch {
      // 报错里可能带着日程内容，不写日志
      if (range === asked) show({ ...view, failed: true });
    }
  });

  /** 过一会儿重新读，期间再来的合成一次 */
  function refresh() {
    clearTimeout(timer);
    timer = setTimeout(() => read(true), MERGE_MS);
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    getSnapshot: () => view,
    /** 打开页面或换月份时调用，马上读 */
    open(from: string, to: string) {
      range = { from, to };
      clearTimeout(timer);
      read(true);
    },
    refresh,
    /** 关掉开关或换了日历：旧内容不能再出现 */
    clear() {
      range = range && { ...range };
      show(NOTHING);
    },
    /** 回到前台、系统日历有变化时重新读。返回解绑 */
    watch(doc: Pick<Document, "visibilityState"> & EventTarget = document, win: EventTarget = window) {
      const onVisible = () => {
        if (doc.visibilityState === "visible") refresh();
      };
      doc.addEventListener("visibilitychange", onVisible);
      win.addEventListener("focus", refresh);
      win.addEventListener(CALENDAR_CHANGED, refresh);
      return () => {
        clearTimeout(timer);
        doc.removeEventListener("visibilitychange", onVisible);
        win.removeEventListener("focus", refresh);
        win.removeEventListener(CALENDAR_CHANGED, refresh);
      };
    },
  };
}

export type EventFeed = ReturnType<typeof createEventFeed>;

const feeds = new WeakMap<SystemSource, EventFeed>();

/** 日历页切走再回来会重新挂载，内容留在这里，不用从空白开始。 */
export function feedOf(source: SystemSource): EventFeed {
  let feed = feeds.get(source);
  if (!feed) {
    feed = createEventFeed(source);
    feeds.set(source, feed);
  }
  return feed;
}
