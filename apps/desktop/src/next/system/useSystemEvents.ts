import { useEffect, useSyncExternalStore } from "react";
import { feedOf, type EventFeedView } from "./feed";
import type { SystemSource } from "./types";

/**
 * from 到 to（首尾都含）每天的系统日程。没开启时只查一次开关，不读日程。
 * 读取失败时 byDay 还是上一次的内容，failed 为 true，页面要注明。
 */
export function useSystemEvents(source: SystemSource, from: string, to: string): EventFeedView {
  const feed = feedOf(source);
  useEffect(() => feed.watch(), [feed]);
  useEffect(() => feed.open(from, to), [feed, from, to]);
  return useSyncExternalStore(feed.subscribe, feed.getSnapshot, feed.getSnapshot);
}
