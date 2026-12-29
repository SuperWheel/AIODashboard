import { showNotice } from "../shell/Notice";
import type { ReminderStatus, SystemSource } from "./types";

const REFUSED_KEY = "aio-next-reminder-refused";
/** 拒绝之后多久内不再自动问 */
export const QUIET_MS = 48 * 60 * 60_000;
export const NOT_ON = "已保存。通知没开，现在不会提醒";

/** 确认窗只有一个，由外壳里的 ReminderAsk 画出来 */
let asking: ((yes: boolean) => void) | null = null;
const listeners = new Set<() => void>();
const setAsking = (next: typeof asking) => {
  asking = next;
  listeners.forEach((listener) => listener());
};
export const reminderAsk = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  isOpen: () => asking !== null,
  answer(yes: boolean) {
    const done = asking;
    setAsking(null);
    done?.(yes);
  },
};
const ask = () => new Promise<boolean>((resolve) => setAsking(resolve));

function refusedAt(): number {
  try {
    return Number(localStorage.getItem(REFUSED_KEY)) || 0;
  } catch {
    return 0;
  }
}
export function noteRefused(at = Date.now()) {
  try {
    localStorage.setItem(REFUSED_KEY, String(at));
  } catch {
    // 记不住就下次再问
  }
}

type Granter = Pick<SystemSource, "reminderStatus" | "requestReminder">;
let running: Promise<boolean> | null = null;

/**
 * 存好带提醒的条目之后调用，返回到时间会不会弹。
 * 没问过就先说明用途再请求；拒绝后 48 小时内不再问，只提示一句。从不抛错，条目已经存好了。
 */
export function ensureReminderPermission(
  source: Granter,
  { now = Date.now, notice = showNotice }: { now?: () => number; notice?: (text: string) => void } = {},
): Promise<boolean> {
  running ??= check(source, now, notice).finally(() => {
    running = null;
  });
  return running;
}

async function check(source: Granter, now: () => number, notice: (text: string) => void): Promise<boolean> {
  try {
    const status = await source.reminderStatus();
    // 电脑上本来就不弹，不用每次都说
    if (!status.supported) return false;
    if (allowed(status)) return true;
    const since = now() - refusedAt();
    const quiet = since >= 0 && since < QUIET_MS;
    if (status.access !== "blocked" && !quiet) {
      if ((await ask()) && allowed(await source.requestReminder())) return true;
      noteRefused(now());
    }
  } catch {
    // 查不到权限时按没开处理，宁可多说一句
  }
  notice(NOT_ON);
  return false;
}

const allowed = ({ access }: ReminderStatus) => access === "granted";
