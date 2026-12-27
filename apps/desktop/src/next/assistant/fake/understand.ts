import type { DayPeriod, Schedule } from "../../api/types";
import { DAY_COLORS } from "../../days/color";
import { nextOccurrence } from "../../days/schedule";
import { KIND_LABEL } from "../../days/text";
import type { DayKind } from "../../days/types";
import { WEEK_STARTS } from "../../settings/catalog";
import { ACCENTS } from "../../settings/preferences";
import type { Preferences } from "../../settings/types";
import { scheduleOf, type CardField, type CardItem, type Draft, type ResultCard } from "../client";
import { formatDay, formatSchedule } from "../format";
import { offsetDay, sampleTitle } from "./samples";
import type { FakeTodo } from "./store";

/** 示例后端对一句话的理解，全靠几条规则，只够看界面和流程。 */
export interface FakeReply {
  text: string;
  /** 会话标题 */
  title?: string;
  draft?: Draft;
  results?: ResultCard[];
  navigate?: { url: string; label: string };
}

export interface FakeContext {
  now: Date;
  id(): string;
  todos: FakeTodo[];
  preferences: Preferences;
  /** 还在等确认、仍勾选着的条目 */
  pending: CardItem[] | null;
}

const PERIODS: Record<string, DayPeriod> = { 上午: "morning", 下午: "afternoon", 晚上: "evening" };
const PAGES = [
  ["统计", "stats"], ["日历", "calendar"], ["设置", "settings"], ["待办", "todo"], ["总览", "overview"],
  ["模型服务", "settings/model"], ["特殊日", "days"],
] as const;
const SCOPES = [["周", "week"], ["月", "month"], ["年", "year"]] as const;
const PROMPTS = new Map([
  ["整理成待办", "好，把要做的事一口气说给我听，我来分。"],
  ["建一个日程", "好，什么时候、和谁、做什么？"],
]);

const pad = (n: number) => String(n).padStart(2, "0");
const isoDay = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const link = (path: string, query: Record<string, string | null | undefined> = {}) => {
  const params = Object.entries(query).filter((entry): entry is [string, string] => Boolean(entry[1]));
  return `aiolist://${path}${params.length ? `?${params.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&")}` : ""}`;
};

function dayOf(token: string, now: Date): string {
  let days = ["今天", "明天", "后天"].indexOf(token);
  if (token.startsWith("周")) days = ("日一二三四五六天".indexOf(token[1]) % 7 - now.getDay() + 7) % 7 || 7;
  return isoDay(offsetDay(now, days));
}

function hourOf(token: string): number {
  if (/^\d+$/.test(token)) return Number(token);
  const digit = (s: string) => "零一二三四五六七八九".indexOf(s.replace("两", "二"));
  const [tens, ones] = token.split("十");
  if (ones === undefined) return digit(tens);
  return (tens ? digit(tens) : 1) * 10 + (ones ? digit(ones) : 0);
}

const at = (day: string, time: string | null, period: DayPeriod | null = null): Schedule =>
  ({ start: { day, time, period }, end: null, all_day: false });

/** 从一句话里拆出时间，剩下的是要做的事。 */
function readTime(text: string, now: Date, defaultDay = isoDay(now)) {
  const date = text.match(/今天|明天|后天|周[一二三四五六日天]/)?.[0];
  const period = text.match(/上午|下午|晚上/)?.[0];
  const clock = text.match(/(\d{1,2}|[零一二两三四五六七八九十]+)点(半)?/);
  const title = [date, period, clock?.[0]].reduce((s: string, part) => s.replace(part ?? "", ""), text).trim();
  if (!date && !period && !clock) return { title, schedule: null };
  const day = date ? dayOf(date, now) : defaultDay;
  if (!clock) return { title, schedule: at(day, null, period ? PERIODS[period] : null) };
  let hour = hourOf(clock[1]);
  if ((period === "下午" || period === "晚上") && hour < 12) hour += 12;
  return { title, schedule: at(day, `${pad(hour)}:${clock[2] ? "30" : "00"}`) };
}

function field(key: string, label: string, type: CardField["type"], value: unknown, text: string, before?: [unknown, string]): CardField {
  return { key, label, type, value, text, before: before?.[0] ?? null, before_text: before?.[1] ?? null };
}

function todoItem(id: string, title: string, schedule: Schedule | null, now: Date): CardItem {
  const side = (s: { day: string | null; time: string | null } | null | undefined) => s?.day && s.day + (s.time ? `T${s.time}` : "");
  return {
    item_id: id, action: "todo.create", object: "待办", verb: "新建", title, target_id: null,
    fields: [
      field("title", "标题", "text", title, title),
      ...(schedule ? [field("schedule", "时间", "schedule", schedule, formatSchedule(schedule, now))] : []),
    ],
    url: link("new/todo", { title, start: side(schedule?.start), end: side(schedule?.end), period: schedule?.start?.period ?? null, all_day: schedule?.all_day ? "1" : null }),
  };
}

function moveItem(id: string, todo: FakeTodo, schedule: Schedule, now: Date): CardItem {
  return {
    item_id: id, action: "todo.update", object: "待办", verb: "修改", title: todo.title, target_id: todo.id,
    fields: [field("schedule", "时间", "schedule", schedule, formatSchedule(schedule, now), [todo.schedule, formatSchedule(todo.schedule, now)])],
    url: link(`todo/${encodeURIComponent(todo.id)}`),
  };
}

function hour(schedule: Schedule): Schedule {
  const { start } = schedule;
  if (!start?.day || !start.time) return schedule;
  const end = new Date(`${start.day}T${start.time}`);
  end.setHours(end.getHours() + 1);
  return { ...schedule, end: { day: isoDay(end), time: `${pad(end.getHours())}:${pad(end.getMinutes())}` } };
}

/** 改期：原来有时长的还是一小时，原来是截止的还是截止。 */
function reschedule(before: Schedule, next: Schedule): Schedule {
  if (before.start?.time && before.end?.time) {
    return hour({ ...next, start: { ...next.start!, time: next.start!.time ?? before.start.time, period: null } });
  }
  if (!before.start && before.end && next.start?.time) {
    return { start: null, end: { day: next.start.day, time: next.start.time }, all_day: false };
  }
  return next;
}

function specialDay(clause: string, { now, id }: FakeContext): CardItem | null {
  const match = clause.match(/^(?:再?记一下|记住)?\s*(.*?)(?:(\d{1,2})\s*月)?\s*(\d{1,2})\s*[号日]\s*(?:是)?\s*(.*)$/);
  const kind = (Object.keys(KIND_LABEL) as DayKind[]).find((k) => clause.includes(KIND_LABEL[k]));
  if (!match || !kind) return null;
  const who = (match[1] + match[4]).replace(KIND_LABEL[kind], "").replace(/的|是/g, "").trim();
  const month = match[2] ? Number(match[2]) : now.getMonth() + 1;
  const date = `${now.getFullYear()}-${pad(month)}-${pad(Number(match[3]))}`;
  const today = isoDay(now);
  const next = nextOccurrence({ date, repeat: "yearly" }, today);
  const left = Math.round((Date.parse(next) - Date.parse(today)) / 86_400_000);
  const title = kind === "countdown" ? who : who + KIND_LABEL[kind];
  const text = `${month}月${Number(match[3])}日`;
  return {
    item_id: id(), action: "special_day.create", object: "特殊日", verb: "新建", title, target_id: null, tag: KIND_LABEL[kind],
    fields: [
      field("kind", "类型", "choice", kind, KIND_LABEL[kind]),
      field("name", "名称", "text", title, title),
      field("date", "日期", "day", date, text),
      field("next", "下一次", "text", next, `${formatDay(next, now)} · ${left} 天后`),
      field("remind", "提醒", "choice", 0, "当天 9:00"),
      field("color", "主题色", "color", DAY_COLORS[0], "暖金"),
    ],
    url: link("new/special-day", { kind, name: title, day: date }),
  };
}

function settingItems(text: string, { preferences, id }: FakeContext): CardItem[] {
  const fields: CardField[] = [];
  const accent = /主题|颜色/.test(text) && ACCENTS.find((a) => text.includes(a.name));
  if (accent) {
    const before = ACCENTS.find((a) => a.key === preferences.accent)!;
    fields.push(field("accent", "主题色", "color", accent.color, accent.name, [before.color, before.name]));
  }
  const week = WEEK_STARTS.find((w) => text.includes(`从${w.name}`));
  if (week && text.includes("每周")) {
    const before = WEEK_STARTS.find((w) => w.key === preferences.week_start)!;
    fields.push(field("week_start", "每周第一天", "choice", week.key, week.name, [before.key, before.name]));
  }
  if (text.includes("顺延") && /关|开|打开/.test(text)) {
    const on = !text.includes("关");
    const name = (value: boolean) => (value ? "开启" : "关闭");
    fields.push(field("late_reminder", "顺延提醒", "choice", on, name(on), [preferences.late_reminder, name(preferences.late_reminder)]));
  }
  // 几项设置合成一条，和真实后端一样
  return fields.length === 0 ? [] : [{
    item_id: id(), action: "settings.update", object: "设置", verb: "修改", title: "外观与习惯", target_id: null,
    fields, url: link("settings/appearance"),
  }];
}

const clausesOf = (text: string) =>
  text.split(/[，。；、\n,;]/).map((s) => s.trim().replace(/^(另外|还有|然后|顺便提醒我|顺便|再加)\s*/, "")).filter(Boolean);

function readItems(text: string, context: FakeContext, base: CardItem[]): CardItem[] {
  const { now, id, todos } = context;
  const items = [...base];
  for (const clause of clausesOf(text)) {
    const [, name, when] = clause.match(/^把?(.+?)(?:改到|挪到)(.+)$/) ?? [];
    const alike = (title: string) => title.includes(name) || name.includes(title);
    if (name) {
      const index = items.findIndex((item) => alike(item.title));
      // 都对得上时，取最短、也就是最贴近的那条
      const todo = todos.filter((t) => alike(t.title)).sort((a, b) => a.title.length - b.title.length)[0];
      const before = index >= 0 ? scheduleOf(items[index]) : todo?.schedule;
      const next = readTime(when, now, before?.start?.day ?? before?.end?.day ?? undefined).schedule;
      if (!next) continue;
      if (index >= 0) {
        const old = items[index];
        const moved = reschedule(before ?? next, next);
        items[index] = old.target_id
          ? moveItem(old.item_id, todos.find((t) => t.id === old.target_id)!, moved, now)
          : todoItem(old.item_id, old.title, moved, now);
      } else if (todo) {
        items.push(moveItem(id(), todo, reschedule(todo.schedule, next), now));
      }
      continue;
    }
    if (/^提前.*提醒/.test(clause)) {
      const last = items[items.length - 1];
      if (last?.object === "特殊日") {
        last.fields = last.fields.map((f) => (f.key === "remind" ? { ...f, value: 1, text: "提前 1 天 9:00" } : f));
      }
      continue;
    }
    const special = specialDay(clause, context);
    if (special) {
      items.push(special);
      continue;
    }
    const { title, schedule } = readTime(clause, now);
    const named = title.replace(/^跟/, "和");
    if (named) items.push(todoItem(id(), named, schedule && /开会|会议/.test(named) ? hour(schedule) : schedule, now));
  }
  return items;
}

function meeting({ now, id }: FakeContext): CardItem[] {
  const day = dayOf("明天", now);
  return [
    todoItem(id(), "改完开题报告", { start: null, end: { day, time: "15:00" }, all_day: false }, now),
    todoItem(id(), "去体检", at(dayOf("周五", now), null, "morning"), now),
    todoItem(id(), "和导师开会", hour(at(day, "15:00")), now),
  ];
}

export function understand(input: string, context: FakeContext): FakeReply {
  const { now, id, todos, pending } = context;
  const text = input.trim();
  const draft_id = id();
  const blocked = (title: string, reason: string, path: string, label: string): FakeReply => ({
    text: "这件事我代办不了。",
    draft: { draft_id, kind: "blocked", title, reason, url: link(path), label },
  });
  const items = (reply: string, list: CardItem[], title?: string): FakeReply => ({
    text: reply,
    title,
    draft: { draft_id, kind: "items", template: list.length === 1 ? "single" : "list", items: list, settled_item_ids: [] },
  });

  if (text.includes("密钥")) return blocked("密钥只能你自己填", "我看不到也改不了模型密钥。到「模型服务」里粘贴新的就行。", "settings/model", "模型服务");
  if (/同步.*(账号|服务器|令牌)/.test(text)) return blocked("同步要你自己来设", "服务器地址和令牌只留在这台设备上，我读不到。", "settings/sync", "同步");
  if (/清空|全部删/.test(text)) return blocked("清空数据要你自己来", "删掉就找不回来了，这一步我不替你做。", "settings/data", "数据");

  const settings = settingItems(text, context);
  if (settings.length > 0) return items(settings[0].fields.length > 1 ? `要改这 ${settings[0].fields.length} 项设置吗？` : "要改这项设置吗？", settings);

  if (/完成了?多少/.test(text)) {
    return {
      text: "这周完成了 12 件，比上周多 3 件。",
      results: [{
        result_id: id(), action: "stats.show", title: "本周 · 12月21日–27日", headline: { value: "12", unit: "件已完成" },
        rows: [["按时", "10 件"], ["延期", "2 件"], ["最忙", "周三"]].map(([title, value]) => ({ title, text: value, url: null })),
        more: 0, url: link("stats", { scope: "week" }),
      }],
    };
  }
  const query = text.match(/^(?:帮我)?(?:找|搜)(?:一下|一找)?(?:跟|和)?(.+?)(?:有关的|的待办)?$/)?.[1].trim();
  if (query) {
    const found = todos.filter((t) => t.title.includes(query));
    return found.length === 0
      ? { text: `没找到跟「${query}」有关的。` }
      : {
          text: `找到 ${found.length} 条。`,
          results: [{
            result_id: id(), action: "todo.search", title: `搜索「${query}」`,
            rows: found.slice(0, 5).map((t) => ({ title: t.title, text: formatSchedule(t.schedule, now), url: link(`todo/${encodeURIComponent(t.id)}`) })),
            more: Math.max(0, found.length - 5), url: null,
          }],
        };
  }

  const own = (Object.keys(KIND_LABEL) as DayKind[]).find((k) => /自己填|自己建/.test(text) && text.includes(KIND_LABEL[k]));
  if (own) {
    return {
      text: "面板打开后，类型已经帮你选好。",
      draft: { draft_id, kind: "link", url: link("new/special-day", { kind: own }), label: `新建${KIND_LABEL[own]}`, detail: "打开面板 · 填好后由你保存" },
    };
  }
  if (/^(打开|去|带我去?|跳到)/.test(text)) {
    const wanted = text.replace(/^(打开|带我去?看?|去|跳到)/, "").replace(/那一?条$/, "").trim();
    const todo = wanted && todos.find((t) => t.title.includes(wanted));
    if (todo) {
      return {
        text: "找到了，是这一条。",
        draft: { draft_id, kind: "link", url: link(`todo/${encodeURIComponent(todo.id)}`), label: todo.title, detail: `待办 · ${formatSchedule(todo.schedule, now)}` },
      };
    }
    const page = PAGES.find(([name]) => text.includes(name));
    const scope = page?.[0] === "统计" && SCOPES.find(([name]) => text.includes(`本${name}`) || text.includes(`这${name}`));
    const q = page?.[0] === "待办" ? text.match(/搜索?(.+)$/)?.[1].trim() : null;
    if (page && q) return { text: "好。", navigate: { url: link("todo", { q }), label: `待办 · ${q}` } };
    if (page) {
      return {
        text: "好。",
        navigate: { url: link(page[1], { scope: scope ? scope[1] : null }), label: scope ? `统计 · 本${scope[0]}` : page[0] },
      };
    }
  }
  const prompt = PROMPTS.get(text);
  if (prompt) return { text: prompt };

  if (text.includes("导师") && text.includes("开题") && !pending) return items("帮你梳理好了，看看对不对。", meeting(context), sampleTitle);
  const list = readItems(text, context, pending ?? []);
  if (list.length === 0) return { text: "没听明白，换个说法试试。" };
  if (pending) return items("改好了，再看一眼。", list);
  const only = list.length === 1 ? list[0] : null;
  return items(only?.tag ? `要建这个${only.tag}吗？` : "梳理好了，看看对不对。", list);
}
