import type { Schedule, TodoKind, TodoRepeat } from "../api/types";
import type { RepeatRule } from "../model/repeat";

/** 面板的取值类型。待办的字段名与后端接口一致（kind、schedule、repeat、reminders、tag_id……）。 */

export type { RepeatRule, Schedule };

export interface SheetTag {
  id: string;
  name: string;
  /** #RRGGBB */
  color: string;
}

/** id 为 null 表示这次新加的，还没写进后端。 */
export interface SheetChild {
  id: string | null;
  title: string;
}

export interface SheetLink {
  id: string | null;
  url: string;
  title: string | null;
}

export interface SheetImage {
  id: string | null;
  title: string;
  /** 新选的图片；已有的图片为 null */
  file: File | null;
  /** 已有图片的预览地址，由调用方读好传进来；新选的图片由面板自己生成预览 */
  preview: string | null;
}

export interface TodoFormValue {
  kind: TodoKind;
  title: string;
  notes: string;
  schedule: Schedule;
  repeat: RepeatRule;
  /** 日程的 #RRGGBB；待办，或日程没选过颜色时为 null */
  color: string | null;
  /** 提前的分钟数，0 是准时，升序；空的是不提醒 */
  reminders: number[];
  /** 闹钟提醒：最靠近到期或开始的那个按闹钟方式提醒 */
  remind_alarm: boolean;
  /** "" 表示没有 */
  location: string;
  tag_id: string | null;
  children: SheetChild[];
  links: SheetLink[];
  images: SheetImage[];
}

export type TodoSheetMode = "new" | "edit";

/** 编辑系统日历里的日程时，面板上哪几项不能动。字符串是写给用户看的原因。 */
export interface SystemLimits {
  /** 重复日程只改这一次，没有重复可选 */
  hideRepeat: boolean;
  /** 时间和重复都不能改 */
  timeLocked: string | null;
  remindLocked: string | null;
}

export type DayKind = "birthday" | "anniversary" | "countdown";

/** 日历「+」进来时上面那排类型。 */
export type SheetKind = TodoKind | DayKind;

export interface DayRemind {
  /** 提前几天，0 是当天；从大到小、不重复 */
  days_before: number[];
  /** HH:MM */
  time: string;
}

export interface DayFormValue {
  kind: DayKind;
  title: string;
  /** #RRGGBB */
  color: string;
  /** YYYY-MM-DD */
  date: string;
  repeat: TodoRepeat;
  remind: DayRemind | null;
  notes: string;
}

/** 切换类型时带过去的内容，免得用户重填。 */
export interface SheetCarry {
  title: string;
  notes: string;
  day: string | null;
}
