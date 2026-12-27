import { weekdayIndex } from "../model/day";
import { daysBetween } from "./schedule";
import type { DayKind, DayView } from "./types";

export const KIND_LABEL: Record<DayKind, string> = {
  birthday: "生日",
  anniversary: "纪念日",
  countdown: "倒数日",
};

const parts = (day: string) => day.split("-").map(Number) as [number, number, number];
export const weekday = (day: string) => `周${"一二三四五六日"[weekdayIndex(day)]}`;
const slashDay = (day: string) => day.replaceAll("-", "/");

function shortDate(day: string): string {
  const [, m, d] = parts(day);
  return `${m}/${d}`;
}

function monthDay(day: string): string {
  const [, m, d] = parts(day);
  return `${m}月${d}日`;
}

/** 不在今年的写上年份 */
function longDate(day: string, today: string): string {
  const year = day.slice(0, 4);
  return year === today.slice(0, 4) ? monthDay(day) : `${Number(year)}年${monthDay(day)}`;
}

/** 「52 岁」「3 周年」。还没开始的第 0 年没有这一段。 */
function yearsText(view: DayView): string {
  if (!view.years || view.years < 0) return "";
  return view.day.kind === "birthday" ? `${view.years} 岁` : `${view.years} 周年`;
}

export interface Figure {
  /** 大字：数字，或「今天」「明天」 */
  big: string;
  unit: string;
  /** 大字是汉字时字号要小一档 */
  word: boolean;
}

/** 卡片中间那一组大字和单位。 */
export function figure(view: DayView, roomy = false): Figure {
  const { daysLeft, day } = view;
  const years = yearsText(view);
  if (daysLeft === 0) {
    if (day.kind === "anniversary" && years) {
      return { big: String(view.years), unit: "周年", word: false };
    }
    const start = day.kind === "birthday" ? "出生" : day.kind === "anniversary" ? "开始" : "到了";
    return { big: "今天", unit: years || start, word: true };
  }
  if (daysLeft === 1) return { big: "明天", unit: years, word: true };
  if (daysLeft < 0) return { big: String(-daysLeft), unit: "天前", word: false };
  // 地方够时，纪念日顺带写上第几周年
  const extra = roomy && day.kind === "anniversary" && years ? ` · ${years}` : "";
  return { big: String(daysLeft), unit: `天后${extra}`, word: false };
}

export const stripDate = (view: DayView) => shortDate(view.on);
export const tileDate = (view: DayView) => `${shortDate(view.on)} ${weekday(view.on)}`;

/** 「5 天后」「明天」「今天」「3 天前」 */
export function distance({ daysLeft }: DayView): string {
  if (daysLeft === 0) return "今天";
  if (daysLeft === 1) return "明天";
  return daysLeft > 0 ? `${daysLeft} 天后` : `${-daysLeft} 天前`;
}

export function viewLabel(view: DayView): string {
  const { big, unit } = figure(view, true);
  return `${KIND_LABEL[view.day.kind]}：${view.day.name}，${big}${unit}，${tileDate(view)}`;
}

/** 日历当天清单里的一行 */
export function rowText(view: DayView): { title: string; sub: string; side: string } {
  const { day } = view;
  const years = yearsText(view);
  const spaced = (d: string) => {
    const [y, m, n] = parts(d);
    return `${y} 年 ${m} 月 ${n} 日`;
  };
  const kind = KIND_LABEL[day.kind];
  if (day.kind === "anniversary") {
    return {
      title: years ? `${day.name} ${years}` : day.name,
      sub: `${kind} · ${spaced(day.date)}起`,
      side: distance(view),
    };
  }
  if (day.kind === "birthday") {
    const when = `${monthDay(view.on)} ${weekday(view.on)}`;
    const age = view.phase === "today" && years ? `满 ${years}` : when;
    return { title: day.name, sub: `${kind} · ${age}`, side: distance(view) };
  }
  return { title: day.name, sub: `${kind} · ${spaced(view.on)}`, side: distance(view) };
}

function weeksAndDays(days: number): string {
  const weeks = Math.floor(days / 7);
  const rest = days % 7;
  if (weeks === 0) return `${days} 天`;
  return rest === 0 ? `${weeks} 周` : `${weeks} 周 ${rest} 天`;
}

function reminderText(view: DayView): string {
  const first = [...view.day.reminders].sort((a, b) => b.days_before - a.days_before)[0];
  if (!first) return "不提醒";
  if (view.phase === "past") return "已结束";
  return first.days_before > 0
    ? `提前 ${first.days_before} 天`
    : `当天 ${first.time.replace(/^0(?=\d:)/, "")}`;
}

export interface CardText extends Figure {
  /** 大字下面那一行 */
  line: string;
  facts: { label: string; value: string }[];
}

/** 贺卡式详情，三种类型各一种写法。 */
export function cardText(view: DayView): CardText {
  const { day, on, today, daysLeft } = view;
  const years = yearsText(view);
  const date = `${longDate(on, today)} ${weekday(on)}`;
  const reminder = { label: "提醒", value: reminderText(view) };
  const started = day.date <= today;

  if (day.kind === "anniversary") {
    const since = daysBetween(day.date, today);
    const facts = [
      { label: "开始于", value: slashDay(day.date) },
      started
        ? { label: "已经", value: `${since} 天` }
        : { label: "还有", value: weeksAndDays(-since) },
      reminder,
    ];
    // 纪念日的主角是第几周年，离现在多远写在下面
    return years
      ? { big: String(view.years), unit: "周年", word: false, line: `${distance(view)} · ${date}`, facts }
      : { ...figure(view), line: date, facts };
  }

  if (day.kind === "birthday") {
    const nextYear = on.slice(0, 4) !== today.slice(0, 4);
    const facts = [
      { label: "出生", value: slashDay(day.date) },
      { label: nextYear ? "明年" : "今年", value: years || "出生" },
      reminder,
    ];
    if (daysLeft === 0 && years) {
      return { big: String(view.years), unit: "岁", word: false, line: `今天 · ${date}`, facts };
    }
    const base = figure(view);
    return {
      ...base,
      // 岁数已经写在下面那一行，「明天」后面不再重复
      unit: daysLeft === 1 ? "" : base.unit,
      line: years ? `${date} · 满 ${years}` : date,
      facts,
    };
  }

  const [y] = parts(on);
  return {
    ...figure(view),
    line: `${y}年${monthDay(on)} ${weekday(on)}`,
    facts: [
      { label: "目标日", value: slashDay(on) },
      daysLeft < 0
        ? { label: "已过", value: weeksAndDays(-daysLeft) }
        : { label: "还有", value: daysLeft === 0 ? "就是今天" : weeksAndDays(daysLeft) },
      reminder,
    ],
  };
}
