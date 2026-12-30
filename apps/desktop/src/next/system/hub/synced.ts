import { currentTime } from "../../model/clock";
import { timeAgo } from "../../settings/sync";
import { SYSTEM_CALENDAR } from "../types";

/** 上次同步成功的时间。只存时间戳 */
const PREFIX = "aio-next-synced:";
const listeners = new Set<() => void>();
let changes = 0;

export function syncedAt(id: string): number | null {
  try {
    const at = Number(localStorage.getItem(PREFIX + id));
    return at > 0 && at < 8.64e15 ? at : null;
  } catch {
    return null;
  }
}

function write(id: string, at: number | null) {
  try {
    if (at === null) localStorage.removeItem(PREFIX + id);
    else localStorage.setItem(PREFIX + id, String(at));
  } catch {
    // 记不住就一直写「还没同步过」
  }
  changes++;
  listeners.forEach((listener) => listener());
}

export const noteSynced = (id: string = SYSTEM_CALENDAR) => write(id, currentTime().getTime());
export const forgetSynced = (id: string) => write(id, null);

/** 界面靠它知道时间变了，内容用 syncedAt 取 */
export const syncedStore = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  getSnapshot: () => changes,
};

/** 「2 分钟前同步过」；没有记录返回 null */
export const syncedText = (at: number | null, now: number) =>
  at === null ? null : `${timeAgo(new Date(at).toISOString(), now)}同步过`;
