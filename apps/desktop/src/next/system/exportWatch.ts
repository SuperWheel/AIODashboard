import { useEffect } from "react";
import { watchForeground } from "../sync/autoSync";
import { exportingOf, type Exporting } from "./exporting";
import { CALENDAR_CHANGED } from "./feed";
import type { SystemSource } from "./types";

/** 系统日历一次改动会连着通知好几下，也可能还没写完，等一秒再比对 */
export const SETTLE_MS = 1000;
/** 启动时先让首页读完，晚一点再比对 */
export const START_MS = 1500;

/** 启动、回到前台、系统日历有变化时比对一次。没开启时后端什么都不做。返回解绑。 */
export function watchExporting(
  exporting: Pick<Exporting, "sync">,
  doc: Pick<Document, "visibilityState"> & EventTarget = document,
  win: EventTarget = window,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let started = false;
  const later = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(exporting.sync, ms);
  };
  const unwatch = watchForeground({
    setForeground(on) {
      if (!on) return clearTimeout(timer);
      // 回到前台时 visibilitychange 和 focus 会一起来，合成一次
      later(started ? 0 : START_MS);
      started = true;
    },
    poke: () => {},
  }, doc, win);
  const onChange = () => {
    if (doc.visibilityState === "visible") later(SETTLE_MS);
  };
  win.addEventListener(CALENDAR_CHANGED, onChange);
  return () => {
    unwatch();
    win.removeEventListener(CALENDAR_CHANGED, onChange);
    clearTimeout(timer);
  };
}

/** 外壳用一次。onChanged：条目可能变了，各页重读；openPage：打开系统日历的详情。 */
export function useExportWatch(source: SystemSource, onChanged: () => void, openPage: () => void) {
  useEffect(() => exportingOf(source).setOpenPage(openPage), [source, openPage]);
  useEffect(() => exportingOf(source).onChanged(onChanged), [source, onChanged]);
  useEffect(() => watchExporting(exportingOf(source)), [source]);
}
