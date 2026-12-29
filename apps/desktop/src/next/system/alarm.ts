import { showNotice } from "../shell/Notice";
import type { ExportItemInfo } from "./exportTypes";
import { noteRefused } from "./permission";
import type { Access, SystemSource } from "./types";

/** 「提醒」抽屉和面板要知道的：这台手机能不能按闹钟提醒、现在由谁提醒。 */
export interface AlarmInfo {
  /** 这台手机有闹钟提醒 */
  supported: boolean;
  /** 正在写进系统日历 */
  connected: boolean;
  /** 编辑的那一条现在的情况，新建时是 null */
  item: ExportItemInfo | null;
  /** 通知权限，电脑上是 null */
  notify: Access | null;
}
export const NO_ALARM: AlarmInfo = { supported: false, connected: false, item: null, notify: null };

type Asked = Pick<SystemSource, "exportStatus" | "exportItem" | "reminderStatus">;

/** id 是正在编辑的那条。新建时没有编号，只为了知道这台手机支不支持。读不到的按没有算。 */
export async function readAlarm(source: Asked, id?: string): Promise<AlarmInfo> {
  const quiet = <T>(job: Promise<T>) => job.catch(() => null);
  const [status, item, reminder] = await Promise.all([
    quiet(source.exportStatus()), quiet(source.exportItem("todo", id ?? "")), quiet(source.reminderStatus()),
  ]);
  return {
    supported: item?.alarm_supported ?? false,
    connected: status?.state === "on",
    item: id ? item : null,
    notify: reminder?.supported ? reminder.access : null,
  };
}

const BY_CALENDAR = "交给系统日历按闹钟方式提醒";
const PLAIN_ONLY = "只有普通提醒";
/** 打开了闹钟，读回来却没有 */
const lostAlarm = ({ item }: AlarmInfo) =>
  !!item?.linked && (item.note === "alarm_unavailable" || item.alarm === false);

/** 抽屉里「闹钟提醒」那一行。null 是整行不显示；toggle 为假时只有文字，没有开关。 */
export function alarmRow({ on, saved, reminders, info }: {
  on: boolean;
  /** 这一条原来就开着 */
  saved: boolean;
  /** 选了几个提醒 */
  reminders: number;
  info: AlarmInfo;
}): { toggle: boolean; disabled: boolean; note: string } | null {
  if (!info.supported) return on ? { toggle: false, disabled: true, note: "这台手机只有普通提醒" } : null;
  if (reminders === 0) return { toggle: true, disabled: true, note: "先选一个提醒" };
  // 响不响由系统日历决定，没在真机上确认过，不能写「会响铃」
  const note = !on ? BY_CALENDAR
    : !info.connected ? "连接系统日历后才按闹钟方式提醒，现在只弹通知"
      : saved && lostAlarm(info) ? `系统日历没有存下闹钟，现在${PLAIN_ONLY}`
        : reminders > 1 ? "只有最晚的那个按闹钟方式提醒" : BY_CALENDAR;
  return { toggle: true, disabled: false, note };
}

/**
 * 编辑面板「提醒」下面的一句。only 说提醒弱在哪；enable 为真时后面跟「开启」按钮。
 * coming：原来存的提醒里还有没到的，都过去了就不用说。
 */
export function remindWarning({ alarm, coming, info }: {
  /** 原来存的闹钟开关 */
  alarm: boolean;
  coming: boolean;
  info: AlarmInfo;
}): { text: string; enable: boolean } | null {
  if (!info.item || !coming) return null;
  if (info.item.reminded_by === "none" && info.notify !== null && info.notify !== "granted") {
    return { text: "现在不会提醒", enable: true };
  }
  return alarm && info.supported && info.connected && lostAlarm(info) ? { text: PLAIN_ONLY, enable: false } : null;
}

/** 用户点了「开启」。系统不再弹窗的，带他去系统设置。 */
export async function enableReminder(
  source: Pick<SystemSource, "reminderStatus" | "requestReminder" | "openSettings">,
  notice: (text: string) => void = showNotice,
): Promise<void> {
  try {
    if ((await source.reminderStatus()).access === "blocked") return await source.openSettings("notification");
    if ((await source.requestReminder()).access === "granted") return;
    noteRefused();
    notice("通知没有打开，现在不会提醒");
  } catch {
    notice("没能打开通知，再试一次");
  }
}
