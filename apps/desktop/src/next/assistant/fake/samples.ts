import type { SessionSummary, SessionTag, StoredMessage } from "../client";

export const sampleText = "明天下午三点跟导师开会，开会前把开题报告改完，另外周五上午去体检";
export const revisionText = "把体检改到周六上午，顺便提醒我带上体检单";
export const sampleTitle = "开题报告、体检和导师会议";

export function offsetDay(date: Date, days: number): Date {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}

export function itemTags(todos: number, events: number): SessionTag[] {
  const tags: SessionTag[] = [];
  if (todos) tags.push({ tone: "result", label: `待办 ${todos}` });
  if (events) tags.push({ tone: "result", label: `日程 ${events}` });
  return tags;
}

export type Conversation = SessionSummary & { messages: StoredMessage[] };

export function sampleSessions(now: Date): Conversation[] {
  function at(days: number, hour: number, minute: number) {
    const date = offsetDay(now, days);
    date.setHours(hour, minute, 0, 0);
    return date;
  }

  const today = at(0, 14, 2);
  if (today > now) {
    today.setTime(Math.max(at(0, 0, 0).getTime(), now.getTime() - 3600000));
  }

  function conversation(
    session_id: string, title: string, date: Date, tags: SessionTag[], user: string, reply: string
  ): Conversation {
    return {
      session_id, title, updated_at: date.toISOString(), tags,
      messages: [
        { message_id: session_id + "-1", role: "user", text: user, results: [] },
        { message_id: session_id + "-2", role: "assistant", text: reply, results: [] },
      ],
    };
  }

  return [
    conversation(
      "cpa", "CPA 12 月复习安排", offsetDay(now, -6), itemTags(9, 4),
      "帮我把 12 月的 CPA 复习分成每周的小任务，再安排四次模拟考试。",
      "分成了 9 项待办，四次模拟考试也放进日历了。"
    ),
    conversation(
      "meeting", "把周三的例会挪到周四", at(-1, 10, 40),
      [...itemTags(0, 1), { tone: "status", label: "已改期" }],
      "把周三的例会挪到周四，时间不变。", "例会改到周四了，还是原来的时间。"
    ),
    conversation(
      "shopping", "周末采购清单", at(-1, 21, 15), itemTags(6, 0),
      "周末记得买牛奶、面包、鸡蛋、苹果、纸巾和洗衣液。",
      "六样都记下了，买完一件就能勾掉一件。"
    ),
    conversation(
      "stats", "带我去统计页", today, [{ tone: "status", label: "打开了统计" }],
      "带我去统计页。", "打开了统计。"
    ),
  ];
}
