import type { TodoRepeat } from "../api/types";

export const REPEAT_TEXT: Record<TodoRepeat, string> = {
  none: "不重复",
  daily: "每天",
  weekly: "每周",
  monthly: "每月",
  yearly: "每年",
};

/** 时间后面写上「· 每周」；没有时间就只写「每周」。 */
export function withRepeat(text: string, repeat?: TodoRepeat): string {
  return [text, repeat && REPEAT_TEXT[repeat]].filter(Boolean).join(" · ");
}

/**
 * 界面认一张卡片用的标识。重复待办的几次编号相同，要带上是哪一次；不重复的就是编号本身。
 * 只有调后端时才拆开。
 */
export function taskKey(id: string, occurrence?: { day: string } | null): string {
  return occurrence ? `${id}@${occurrence.day}` : id;
}

export function todoRef(key: string): { id: string; occurrence?: string } {
  const [id, occurrence] = key.split("@");
  return occurrence ? { id, occurrence } : { id };
}

/** 删除作用于整条：同一条的几次只留一个编号。 */
export function todoIds(keys: Iterable<string>): string[] {
  return [...new Set([...keys].map((key) => todoRef(key).id))];
}
