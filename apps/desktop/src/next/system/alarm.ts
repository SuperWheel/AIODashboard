import type { TodoKind } from "../api/types";
import { showNotice } from "../shell/Notice";
import type { ExportItemInfo } from "./exportTypes";
import { noteRefused } from "./permission";
import type { Access, SystemSource } from "./types";

/**
 * 「提醒」抽屉和面板要知道的：这台手机能不能按闹钟提醒、现在由谁提醒。
 * 待办由 AIOlist 自己响，只看 notify 和 exact；日程写进系统日历，看 supported 和 connected。
 */
export interface AlarmInfo {
  /** 正在编辑的是哪一种。能在面板里切换，由面板按当前选的填 */
  kind: TodoKind;
  /** 这台手机的系统日历有闹钟提醒 */
  supported: boolean;
  /** 正在写进系统日历 */
  connected: boolean;
  /** 编辑的那一条现在的情况，新建时是 null */
  item: ExportItemInfo | null;
  /** 通知权限，电脑上是 null */
  notify: Access | null;
  /** 有没有「闹钟和提醒」权限，没有时可能晚几分钟 */
  exact: boolean;
}
export const NO_ALARM: AlarmInfo = {
  kind: "todo", supported: false, connected: false, item: null, notify: null, exact: false,
};

type Asked = Pick<SystemSource, "exportStatus" | "exportItem" | "reminderStatus">;

/** id 是正在编辑的那条。新建时没有编号，只为了知道这台手机支不支持。读不到的按没有算。 */
export async function readAlarm(source: Asked, id?: string): Promise<AlarmInfo> {
  const quiet = <T>(job: Promise<T>) => job.catch(() => null);
  const [status, item, reminder] = await Promise.all([
    quiet(source.exportStatus()), quiet(source.exportItem("todo", id ?? "")), quiet(source.reminderStatus()),
  ]);
  return {
    kind: "todo",
    supported: item?.alarm_supported ?? false,
    connected: status?.state === "on",
    item: id ? item : null,
    notify: reminder?.supported ? reminder.access : null,
    exact: reminder?.exact ?? false,
  };
}

const BY_CALENDAR = "交给系统日历按闹钟方式提醒";
const PLAIN_ONLY = "只有普通提醒";
const BY_AIOLIST = "到点由 AIOlist 像闹钟一样响";
/** 打开了闹钟，读回来却没有 */
const lostAlarm = ({ item }: AlarmInfo) =>
  !!item?.linked && (item.note === "alarm_unavailable" || item.alarm === false);

/** 待办按闹钟响缺的那项权限 */
export type AlarmNeed = "notification" | "exact_alarm";
export interface AlarmRow {
  toggle: boolean;
  disabled: boolean;
  note: string;
  /** 缺权限时多出的一句，后面跟「去开启」 */
  lack?: { text: string; need: AlarmNeed };
}

/** 两项都缺时先说通知：没有它根本不会响 */
function lackOf({ notify, exact }: AlarmInfo): AlarmRow["lack"] {
  if (notify !== "granted") return { text: "没有通知权限，现在不会响", need: "notification" };
  return exact ? undefined : { text: "没有「闹钟和提醒」权限，可能晚几分钟", need: "exact_alarm" };
}

function todoRow(on: boolean, reminders: number, info: AlarmInfo): AlarmRow {
  if (!on) return { toggle: true, disabled: false, note: `打开后，${BY_AIOLIST}` };
  const last = reminders > 1 ? "；只限最晚的那个，其他只弹通知" : "";
  return { toggle: true, disabled: false, note: `${BY_AIOLIST}，最多响 5 分钟${last}`, lack: lackOf(info) };
}

/** 抽屉里「闹钟提醒」那一行。null 是整行不显示；toggle 为假时只有文字，没有开关。 */
export function alarmRow({ on, saved, reminders, info }: {
  on: boolean;
  /** 这一条原来就开着 */
  saved: boolean;
  /** 选了几个提醒 */
  reminders: number;
  info: AlarmInfo;
}): AlarmRow | null {
  const todo = info.kind === "todo";
  if (!(todo ? info.notify !== null : info.supported)) return on ? { toggle: false, disabled: true, note: "这台手机只有普通提醒" } : null;
  if (reminders === 0) return { toggle: true, disabled: true, note: "先选一个提醒" };
  if (todo) return todoRow(on, reminders, info);
  // 响不响由系统日历决定，没在真机上确认过，不能写「会响铃」
  const note = !on ? BY_CALENDAR
    : !info.connected ? "连接系统日历后才按闹钟方式提醒，现在只弹通知"
      : saved && lostAlarm(info) ? `系统日历没有存下闹钟，现在${PLAIN_ONLY}`
        : reminders > 1 ? "只有最晚的那个按闹钟方式提醒" : BY_CALENDAR;
  return { toggle: true, disabled: false, note };
}

/**
 * 编辑面板「提醒」下面的一句。only 说提醒弱在哪；enable 为真时后面跟「开启」按钮。
 * 「只有普通提醒」说的是系统日历没存下闹钟，待办没有这回事。
 * coming：原来存的提醒里还有没到的，都过去了就不用说。
 */
export function remindWarning({ alarm, coming, info }: {
  /** 原来存的闹钟开关 */
  alarm: boolean;
  coming: boolean;
  info: AlarmInfo;
}): { text: string; enable: boolean } | null {
  if (!info.item || !coming) return null;
  // 后端不看通知权限，没有权限时也报 aiolist；只有系统日历弹的才不受影响
  if (info.item.reminded_by !== "system" && info.notify !== null && info.notify !== "granted") {
    return { text: "现在不会提醒", enable: true };
  }
  return info.kind === "event" && alarm && info.supported && info.connected && lostAlarm(info) ? { text: PLAIN_ONLY, enable: false } : null;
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

/** 「闹钟提醒」缺权限时点了「去开启」。不管成没成都重新读一次；去了系统设置的，回来时面板还会再读。 */
export async function enableAlarm(
  source: Pick<SystemSource, "reminderStatus" | "requestReminder" | "openSettings">,
  need: AlarmNeed,
  reread: () => void,
  notice: (text: string) => void = showNotice,
): Promise<void> {
  if (need === "exact_alarm") await source.openSettings(need).catch(() => notice("系统设置没有打开"));
  else await enableReminder(source, notice);
  reread();
}
