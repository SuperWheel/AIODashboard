import type { SettingItem } from "../settings/catalog";
import { relativeDay } from "../model/schedule";
import type {
  ConflictField, EventDetail, EventScope, ExportItem, ExportItemInfo, ExportPreview, ExportStatus,
} from "./exportTypes";
import type { SystemCalendar } from "./types";

/** 「写进系统日历」要显示的字，都是纯函数。 */
export const EXPORT = "写进系统日历";
export const DAYS = "读入特殊日";

const SKIP_TEXT: Record<string, string> = {
  invalid_time: "时间没填完整",
  invalid_repeat: "系统日历写不了这种重复",
  invalid_reminders: "系统日历写不了这些提醒",
  past: "已经过去",
  duplicate: "系统日历里已经有了",
};
export const skipText = (reason: string) => SKIP_TEXT[reason] ?? "现在写不了";

const NOTE_TEXT: Record<string, string> = {
  unsupported_rule: "系统日历里的重复规则 AIOlist 认不出来，时间和重复没有同步",
  multiline_location: "系统日历里的地点有好几行，地点没有同步",
  long_title: "系统日历里的标题太长，标题没有同步",
  february_gap: "2 月没有这一天，那个月不会出现",
  reminder_unavailable: "系统日历没有存下提醒",
  alarm_unavailable: "只有普通提醒",
  occurrence_removed: "其中一次在系统日历里已经删了",
  calendar_guests: "有其他参与人，只从系统日历读，不写回去",
  calendar_readonly: "这个日历只读，不写回去",
  calendar_permission: "没有日历权限，还没写进去",
  duplicate: "系统日历里有两条一样的，先不动它们",
  identity: "和系统日历里那条对不上了，先不动它",
};
export const noteText = (note: string) => NOTE_TEXT[note] ?? "没有同步好，之后会再试";

const REASON_TEXT: Record<string, string> = {
  calendar_guests: "有其他参与人，没有删。请到系统日历里删",
  calendar_readonly: "这个日历是只读的，没有删",
  calendar_dingtalk: "这是钉钉的日程，没有删。要删请到钉钉里删",
  calendar_permission: "没有日历权限，没有删",
};
export const deleteFailText = (reason: string | null) =>
  REASON_TEXT[reason ?? ""] ?? "没有删成，这条日程可能刚改过，请重新打开再试";

/** 报错前面可能带着「没有权限：」这样的话 */
export const hasCode = (error: unknown, code: string) =>
  String(error instanceof Error ? error.message : error).includes(code);

export function itemTime({ day, time, repeat }: ExportItem, today: string): string {
  const when = day ? `${relativeDay(day, today)}${time ? ` ${time}` : ""}` : "没有日期";
  return repeat ? `${when} · 重复` : when;
}
export const itemTitle = ({ title }: Pick<ExportItem, "title">) => title.trim() || "没有标题";

/** 接上以后提醒由谁弹 */
export const ringText = (status: Pick<ExportStatus, "system_rings"> | null) =>
  status?.system_rings
    ? "写进去的日程和特殊日，提醒由系统日历弹；待办的提醒由 AIOlist 弹。两台手机登同一个账号时，两台都会提醒。"
    : "这台手机的日历应用不一定会弹提醒，所以还是由 AIOlist 弹。日历应用也弹时，会提醒两次。";

/** 只在本机的日历不会同步到云端 */
export const isLocal = ({ account_type }: SystemCalendar) => account_type.toUpperCase() === "LOCAL";
export const accountText = (calendar: SystemCalendar) =>
  isLocal(calendar) ? "只在这台手机" : calendar.account_name || "没有账号名";
export const cloudText = (calendar: SystemCalendar) =>
  isLocal(calendar) ? "这个日历只在这台手机里，不会同步到云端。" : "标题会随这个账号同步到云端。";

/** 「已经过去 2 条、系统日历写不了这种重复 1 条」。可能重复的在下面单独列，这里不算 */
export function skippedText(preview: Pick<ExportPreview, "skipped" | "duplicates">): string {
  const listed = new Set(preview.duplicates.map(({ item }) => `${item.kind}:${item.id}`));
  const counts = new Map<string, number>();
  for (const { item, reason } of preview.skipped) {
    if (listed.has(`${item.kind}:${item.id}`)) continue;
    counts.set(skipText(reason), (counts.get(skipText(reason)) ?? 0) + 1);
  }
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  if (total === 0) return "";
  return `跳过 ${total} 条：${[...counts].map(([text, n]) => `${text} ${n} 条`).join("、")}`;
}

export function writeText(preview: Pick<ExportPreview, "write" | "with_reminders">, included: number): string {
  const total = preview.write.length + included;
  if (total === 0) return "现在没有要写入的，以后新建的会写进去";
  const remind = preview.with_reminders > 0 ? `，其中 ${preview.with_reminders} 条会提醒` : "";
  return `将写入 ${total} 条${remind}`;
}

/** 状态下面那句话和按钮。没有要说的返回 null；action 是 null 时没有按钮 */
export function pauseText(status: Pick<ExportStatus, "state" | "paused">): { text: string; action: "authorize" | "rewrite" | "retry" | null; label?: string } | null {
  if (status.state === "needs_permission") {
    return { text: "日历权限被关掉了，现在写不进系统日历，提醒由 AIOlist 弹。", action: "authorize", label: "重新授权" };
  }
  if (status.paused === "empty") {
    return {
      text: "系统日历里一条都读不到，已经暂停。AIOlist 里的都还在。",
      action: "rewrite", label: "重新写进系统日历",
    };
  }
  if (status.paused === "disconnected") {
    return {
      text: "原来写的那个日历或账号不在了，已经暂停。要换日历，先关掉再打开。",
      action: "retry", label: "重试",
    };
  }
  if (status.paused === "dingtalk") {
    // 再试也还是这本日历，上面的开关就是出路，不另给按钮
    return {
      text: "写到的是钉钉的日历，已经暂停。以前写进去的不会动。要继续写，先关掉再打开，另选一个日历。",
      action: null,
    };
  }
  if (status.state === "paused" || status.state === "error") {
    return { text: "系统日历没有读出来，已经暂停。下次打开 AIOlist 会再试。", action: "retry", label: "重试" };
  }
  return null;
}

export function countText({ waiting, failed }: Pick<ExportStatus, "waiting" | "failed">): string {
  return [
    waiting > 0 && `还在排队 ${waiting} 条`,
    failed > 0 && `没写成 ${failed} 条，会自动重试`,
  ].filter(Boolean).join("，");
}

const FIELD_TEXT: Record<ConflictField, string> = {
  title: "标题", time: "时间", location: "地点", repeat: "重复", remind: "提醒",
};
export const fieldText = (field: ConflictField) => FIELD_TEXT[field] ?? "内容";

export const withdrawHint = (count: number) => `系统日历里还有 ${count} 条以前写进去的待办`;
export const withdrawnText = (removed: number, failed: number) =>
  failed > 0 ? `撤回了 ${removed} 条，还有 ${failed} 条没撤成，可以再试` : `已从系统日历里撤回 ${removed} 条`;
const KEPT_TEXT: Record<string, string> = {
  calendar_guests: "有其他参与人，请到系统日历里删",
  calendar_readonly: "所在的日历是只读的，AIOlist 删不了",
  calendar_dingtalk: "在钉钉的日历里，要删请到钉钉里删",
  identity: "和 AIOlist 写进去的对不上了，不会删",
};
export const keptText = (reason: string) => KEPT_TEXT[reason] ?? "现在撤不回来";

/** 等用户决定的事。冲突已经按 AIOlist 的处理了，不算。 */
export function pendingText({ missing, deletes, paused }: ExportStatus): string {
  if (missing.length > 0) return `有 ${missing.length} 条在系统日历里不见了，要你决定`;
  if (deletes.length > 0) return `有 ${deletes.length} 条系统日程等你确认删除`;
  if (paused === "dingtalk") return "写到的是钉钉的日历，已经暂停写入";
  return paused === "empty" ? "系统日历里一条都读不到，已经暂停写入" : "";
}
/** 是不是同一批事。只有编号，没有标题，可以存下来 */
export function pendingMark(status: ExportStatus): string {
  if (!pendingText(status)) return "";
  const ids = (items: ExportItem[]) => items.map(({ id }) => id).sort().join(",");
  const paused = status.paused === "empty" || status.paused === "dingtalk" ? status.paused : "";
  return [paused, ids(status.missing), ids(status.deletes)].join("|");
}
export const deletedText = (count: number) => `系统日历里删了 ${count} 条，这里也删了`;

export function exportValue(status: ExportStatus): string {
  if (status.state === "off") return "已关闭";
  if (status.state === "needs_permission") return "需要授权";
  return status.state === "on" ? "已开启" : "已暂停";
}
export function exportItems(status: ExportStatus | null): SettingItem[] {
  if (!status || status.state === "mobile_only") return [];
  const base = { group: "system", parent: "系统日历" } as const;
  return [
    { ...base, key: "system_export", name: EXPORT, value: exportValue(status), row: "system_export" },
    { ...base, key: "system_days", name: DAYS, value: status.days.on ? "已开启" : "已关闭", row: "system_days" },
  ];
}

/* ---------- 系统日程的详情 ---------- */

/** 不重复的没有「哪一次」可选，按整条处理 */
export const defaultScope = ({ repeating }: Pick<EventDetail, "repeating">): EventScope => (repeating ? "once" : "series");

export const DELETE_WARNING = "系统日历里也会删掉，找不回来，登了同一账号的其他设备也会删。";

export const GUESTS_DELETE = "这条日程有其他参与人，删除后系统日历可能会通知他们。";
export const GUESTS_EDIT = "这条日程有其他参与人，保存后系统日历可能会通知他们。";
export const EDIT_STALE = "这条日程刚在系统日历里改过，请重新打开";
const EDIT_FAILED: Record<string, string> = {
  calendar_readonly: "这个日历是只读的，没有保存",
  calendar_dingtalk: "这是钉钉的日程，没有保存。要修改请到钉钉里改",
  calendar_permission: "没有日历权限，没有保存",
};
export const editFailText = (reason: string) => EDIT_FAILED[reason] ?? "没能保存，请再试一次";

/** 改不了、删不了的原因；都能做返回 null */
export function blockedText({ writable, dingtalk, can_edit, can_delete }: EventDetail): { text: string; open: boolean } | null {
  if (dingtalk) return { text: "这是钉钉的日程，要修改请到钉钉里改。", open: false };
  if (!writable) return { text: "这个日历是只读的，AIOlist 改不了。", open: false };
  if (can_edit && can_delete) return null;
  if (can_edit) return { text: "这条不能在这里删，请到系统日历里删。", open: true };
  return { text: `这条不能在这里${can_delete ? "改，请到系统日历里改" : "改或删，请到系统日历里操作"}。`, open: true };
}

/* ---------- 删除由系统日程转来的待办 ---------- */

/** 原日程不会跟着删的两种情况 */
export const keepsOriginal = ({ note }: Pick<ExportItemInfo, "note">) =>
  note === "calendar_guests" || note === "calendar_readonly";

const ORIGINAL_GONE = "系统日历里原来的日程也会删掉，找不回来，登了同一账号的其他设备也会删。";
/** 删除确认里补的话。total 是一共要删几条，notes 是其中由系统日程转来的；days 是读入的特殊日 */
export function originalsText(total: number, notes: readonly Pick<ExportItemInfo, "note">[], days = false): string {
  const [one, from] = days ? ["个", "读入"] : ["条", "转来"];
  const kept = notes.filter(keepsOriginal).length;
  const gone = notes.length - kept;
  const lines: string[] = [];
  if (total === 1) {
    if (gone > 0) lines.push(`这${one}是从系统日历${from}的，${ORIGINAL_GONE}`);
    if (kept > 0) {
      const why = notes[0].note === "calendar_guests" ? "有其他参与人" : "在只读日历里";
      lines.push(`系统日历里原来的日程${why}，不会跟着删。`);
    }
  } else {
    if (gone > 0) lines.push(`其中 ${gone} ${one}是从系统日历${from}的，${ORIGINAL_GONE}`);
    if (kept > 0) lines.push(`另有 ${kept} ${one}原来的日程不能从这里删，会留在系统日历里。`);
  }
  return lines.join("");
}
