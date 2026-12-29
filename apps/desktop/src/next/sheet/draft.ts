import type { TodoKind } from "../api/types";
import type { RepeatRule } from "../model/repeat";
import { dueAt } from "../model/schedule";
import { pickRepeat, repeatAfter } from "./repeat";
import { canRemind, draftOf, kindOf, presetSchedule, switchKind, toSchedule, type ScheduleDraft } from "./schedule";
import type { SheetChild, TodoFormValue, TodoSheetMode } from "./types";
import { EMPTY_TODO } from "./value";

/**
 * 待办和日程共用的草稿（023 ADDED-11、ADDED-15、ADDED-16）。
 * 时间、提醒、重复互相牵动，都从这里改；其余字段直接换 fields。
 * fields 里的颜色和子任务切换类型时留着，交出去时由 formValue 按类型取舍。
 */
export interface TodoDraft {
  fields: Omit<TodoFormValue, "kind" | "schedule">;
  time: ScheduleDraft;
  /** 用户自己选过提醒，之后就不再替他选「准时」 */
  touched: boolean;
  /** 切换之前那种类型填的内容。arrived 是切过来时算出的时间，没再动过才能原样切回去 */
  other: (Pick<TodoFormValue, "reminders" | "repeat"> & { time: ScheduleDraft; arrived: ScheduleDraft }) | null;
}

export interface DraftSeed {
  mode: TodoSheetMode;
  initial?: Partial<TodoFormValue>;
  /** 新建时预填的那一天 */
  presetDate?: string;
  subtask?: boolean;
  today: string;
  nowTime: string;
}

const dated = (time: ScheduleDraft) => canRemind(toSchedule(time));
const same = (a: ScheduleDraft, b: ScheduleDraft) => (Object.keys(a) as (keyof ScheduleDraft)[]).every((key) => a[key] === b[key]);

export function startDraft({ mode, initial, presetDate, subtask, today, nowTime }: DraftSeed): TodoDraft {
  const { kind: given, schedule, ...fields } = { ...EMPTY_TODO, ...initial };
  const filled = schedule.start || schedule.end ? schedule : null;
  const kind = subtask ? "todo" : initial?.kind ?? (filled ? kindOf(filled) : given);
  const preset = kind === "event" ? presetSchedule(presetDate ?? today, nowTime) : presetDate ? dueAt(presetDate) : schedule;
  const time = pickRepeat(draftOf(filled ?? (mode === "new" ? preset : schedule), kind), fields.repeat, today);
  const auto = mode === "new" && !initial?.reminders;
  return {
    fields: { ...fields, reminders: auto && dated(time) ? [0] : fields.reminders },
    time,
    touched: mode === "new" && !auto,
    other: null,
  };
}

/** 换时间。填上日期时提醒自动选「准时」，日期清掉时提醒和重复一起清空。 */
export function setTime(draft: TodoDraft, time: ScheduleDraft): TodoDraft {
  const { reminders, remind_alarm, repeat } = draft.fields;
  const [before, after] = [dated(draft.time), dated(time)];
  let next = reminders;
  if (before && !after) next = [];
  if (!before && after && !draft.touched && reminders.length === 0) next = [0];
  return { ...draft, time, fields: {
    ...draft.fields, reminders: next, remind_alarm: remind_alarm && !(before && !after), repeat: repeatAfter(time, repeat),
  } };
}

/** 选重复。没有日期时补成今天。 */
export function pickRule(draft: TodoDraft, repeat: RepeatRule, today: string): TodoDraft {
  return setTime({ ...draft, fields: { ...draft.fields, repeat } }, pickRepeat(draft.time, repeat, today));
}

export function pickReminders(draft: TodoDraft, reminders: number[], remind_alarm = false): TodoDraft {
  return { ...draft, touched: true, fields: { ...draft.fields, reminders, remind_alarm } };
}

/** 切换「待办｜日程」。切过去没动时间就切回来的，原来填的时间还在。 */
export function switchType(draft: TodoDraft, kind: TodoKind, today: string, nowTime: string): TodoDraft {
  if (draft.time.kind === kind) return draft;
  const { reminders, repeat } = draft.fields;
  const { other } = draft;
  // 原来没有到期时间、后来选了重复的，重复要有日期，不能回到空着
  const back = other && same(draft.time, other.arrived) && (dated(other.time) || repeat.unit === "none") ? other.time : null;
  const time = back ?? switchKind(draft.time, kind, today, nowTime);
  let next = { reminders, repeat };
  if (!dated(time)) next = { reminders: [], repeat };
  // 从没有日期的那边过来，提醒和重复都空着，用切换之前那一边的
  else if (!dated(draft.time))
    next = { reminders: draft.touched ? other?.reminders ?? [] : [0], repeat: other?.repeat ?? repeat };
  return { ...draft, time, fields: { ...draft.fields, ...next }, other: { time: draft.time, reminders, repeat, arrived: time } };
}

/** 交给保存的内容：待办没有颜色，日程没有子任务，不提醒的也不响铃。 */
export function formValue({ fields, time }: TodoDraft): TodoFormValue {
  const event = time.kind === "event";
  return {
    ...fields,
    kind: time.kind,
    schedule: toSchedule(time),
    color: event ? fields.color : null,
    remind_alarm: fields.remind_alarm && fields.reminders.length > 0,
    children: event ? [] : fields.children,
  };
}

/** 不能改成日程的原因。写了没按回车的子任务也算；已经存过的，在面板里删了还要先保存。 */
export function eventBlocked(
  mode: TodoSheetMode, initial: readonly SheetChild[], draft: TodoDraft, pending: string,
): string | null {
  const has = (mode === "edit" && initial.length > 0) || draft.fields.children.some((c) => c.title.trim()) || pending.trim();
  return has ? "先处理子任务，才能改成日程" : null;
}
