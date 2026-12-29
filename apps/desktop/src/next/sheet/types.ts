import type { TodoRepeat } from "../api/types";
import type { RepeatRule } from "../model/repeat";

/** 面板的取值类型。待办的字段名与后端接口一致（schedule、repeat、remind_minutes、tag_id……）。 */

export type DayPeriod = "morning" | "afternoon" | "evening";

/** 012 ADDED-1：开始、结束、全天。日期是本地日期，时间是钟面时间，都不换算时区。 */
export interface Schedule {
  start: { day: string | null; time: string | null; period: DayPeriod | null } | null;
  end: { day: string | null; time: string | null } | null;
  all_day: boolean;
}

export type { RepeatRule };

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
  title: string;
  notes: string;
  schedule: Schedule;
  repeat: RepeatRule;
  /** null 不提醒，0 到点时，其余是提前的分钟数 */
  remind_minutes: number | null;
  /** "" 表示没有 */
  location: string;
  tag_id: string | null;
  children: SheetChild[];
  links: SheetLink[];
  images: SheetImage[];
}

export type TodoSheetMode = "new" | "edit" | "event";

export type DayKind = "birthday" | "anniversary" | "countdown";

/** 日历「+」进来时上面那排类型。 */
export type SheetKind = "event" | DayKind;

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
