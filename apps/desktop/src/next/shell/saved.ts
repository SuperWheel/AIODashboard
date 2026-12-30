import type { DayFormValue, TodoFormValue } from "../sheet";
import { ensureReminderPermission, NOT_ON } from "../system/permission";
import type { SystemSource } from "../system/types";
import { showNotice, type NoticeAction } from "./Notice";

export const MAY_LATE = "已保存，提醒可能晚几分钟";
const LATE_KEY = "aio-next-reminder-late";
/** 只说一次，之后在设置页的「提醒」里能看到 */
function firstLate(): boolean {
  try {
    if (localStorage.getItem(LATE_KEY)) return false;
    localStorage.setItem(LATE_KEY, "1");
    return true;
  } catch {
    return false;
  }
}

export const reminds = (value: TodoFormValue | DayFormValue) =>
  "reminders" in value ? value.reminders.length > 0 : value.remind !== null;

/** 「已保存，但有 1 项附件没存上」；都存上了返回空字符串 */
export const partlyText = (failed: number, what: string) =>
  failed > 0 ? `已保存，但有 ${failed} 项${what}没存上` : "";

/**
 * 存好之后要说的话。带提醒的顺便确认能不能弹；两件事都要说时合成一句，不接连弹两条。
 * 系统日历会弹的待办和日程由它提醒，没给通知权限也会弹，这时不说「不会提醒」。
 * 能弹但没有「闹钟和提醒」权限时说一次可能晚，附上去开启的按钮。
 */
export async function afterSave(
  source: Pick<SystemSource, "reminderStatus" | "requestReminder" | "exportStatus" | "openSettings">,
  value: TodoFormValue | DayFormValue,
  partly: string,
  notice: (text: string, action?: NoticeAction) => void = showNotice,
): Promise<void> {
  if (partly) notice(partly);
  if (!reminds(value)) return;
  let refused = false;
  const allowed = await ensureReminderPermission(source, { notice: () => { refused = true; } });
  const late = allowed && !partly
    && await source.reminderStatus().then(({ exact }) => !exact, () => false);
  if (!refused && !late) return;
  const byCalendar = "reminders" in value
    && await source.exportStatus().then((s) => s.state === "on" && s.system_rings, () => false);
  if (byCalendar) return;
  if (late) {
    const run = () => void source.openSettings("exact_alarm").catch(() => {});
    if (firstLate()) notice(MAY_LATE, { label: "准时提醒", run });
    return;
  }
  notice(partly ? `${partly}。${NOT_ON.replace("已保存。", "")}` : NOT_ON);
}
