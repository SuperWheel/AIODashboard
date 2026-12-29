import type { DayFormValue, TodoFormValue } from "../sheet";
import { ensureReminderPermission, NOT_ON } from "../system/permission";
import type { SystemSource } from "../system/types";
import { showNotice } from "./Notice";

export const reminds = (value: TodoFormValue | DayFormValue) =>
  "reminders" in value ? value.reminders.length > 0 : value.remind !== null;

/** 「已保存，但有 1 项附件没存上」；都存上了返回空字符串 */
export const partlyText = (failed: number, what: string) =>
  failed > 0 ? `已保存，但有 ${failed} 项${what}没存上` : "";

/**
 * 存好之后要说的话。带提醒的顺便确认能不能弹；两件事都要说时合成一句，不接连弹两条。
 * 系统日历在写的待办和日程由它提醒，没给通知权限也会响，这时不说「不会提醒」。
 */
export async function afterSave(
  source: Pick<SystemSource, "reminderStatus" | "requestReminder" | "exportStatus">,
  value: TodoFormValue | DayFormValue,
  partly: string,
  notice: (text: string) => void = showNotice,
): Promise<void> {
  if (partly) notice(partly);
  if (!reminds(value)) return;
  let refused = false;
  await ensureReminderPermission(source, { notice: () => { refused = true; } });
  if (!refused) return;
  const byCalendar = "reminders" in value
    && await source.exportStatus().then(({ state }) => state === "on", () => false);
  if (!byCalendar) notice(partly ? `${partly}。${NOT_ON.replace("已保存。", "")}` : NOT_ON);
}
