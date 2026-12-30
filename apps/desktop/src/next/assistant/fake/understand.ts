import type { Schedule, TodoKind } from "../../api/types";
import { DAY_COLORS, DEFAULT_EVENT_COLOR } from "../../days/color";
import { nextOccurrence } from "../../days/schedule";
import { KIND_LABEL } from "../../days/text";
import type { DayKind } from "../../days/types";
import { dueAt, NO_SCHEDULE } from "../../model/schedule";
import { WEEK_STARTS } from "../../settings/catalog";
import { ACCENTS } from "../../settings/preferences";
import type { Preferences } from "../../settings/types";
import { leadText, REMIND_UNITS } from "../../sheet/remind";
import { convertSchedule, presetSchedule } from "../../sheet/schedule";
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

const CLOCK = "(\\d{1,2}|[零一二两三四五六七八九十]+)点(半)?";

/** 从一句话里拆出时间，剩下的是要做的事。说了「三点到四点」的是日程，其余是到期时间。 */
function readTime(text: string, now: Date, defaultDay = isoDay(now)) {
  const date = text.match(/今天|明天|后天|周[一二三四五六日天]/)?.[0];
  // 时段只用来认「下午三点」是几点，光说「上午」的只记日期
  const period = text.match(/上午|下午|晚上/)?.[0];
  const clock = text.match(new RegExp(`${CLOCK}(?:[到至]${CLOCK})?`));
  const title = [date, period, clock?.[0]].reduce((s: string, part) => s.replace(part ?? "", ""), text).trim();
  if (!date && !period && !clock) return { title, schedule: null };
  const day = date ? dayOf(date, now) : defaultDay;
  if (!clock) return { title, schedule: dueAt(day) };
  const time = (hourText: string, half: string | undefined) => {
    const hour = hourOf(hourText);
    return `${pad((period === "下午" || period === "晚上") && hour < 12 ? hour + 12 : hour)}:${half ? "30" : "00"}`;
  };
  const from = time(clock[1], clock[2]);
  const to = clock[3] ? time(clock[3], clock[4]) : null;
  if (!to || to <= from) return { title, schedule: dueAt(day, from) };
  const schedule: Schedule = { start: { day, time: from }, end: { day, time: to }, all_day: false };
  return { title, schedule };
}

/** 「15 分钟和 1 天」→ [15, 1440] */
function readLeads(text: string): number[] {
  const found = [...text.replace("半小时", "30 分钟").matchAll(/(\d+|[一二两三四五六七八九十]+)\s*个?(分钟|小时|天|周)/g)]
    .map(([, count, unit]) => hourOf(count) * REMIND_UNITS.find((u) => u.name === unit)!.minutes);
  return [...new Set(found)].sort((a, b) => a - b);
}

/** 一句话里关于提醒的部分。rest 是去掉它以后剩下的，空的表示说的是前一条。 */
interface Asked {
  rest: string;
  /** 空的是不要提醒 */
  reminders: number[];
  /** 「取消……的提醒」，说的总是已经有的那条 */
  cancel?: boolean;
}

function readRemind(clause: string): Asked | null {
  if (/取消|去掉|关掉/.test(clause) && clause.includes("提醒")) {
    return { rest: clause.replace(/^帮我把?|^把|取消|去掉|关掉|的?提醒我?/g, "").trim(), reminders: [], cancel: true };
  }
  const without = (part: string) => clause.replace(part, "").trim();
  const no = clause.match(/(?:不(?:用|要|必|需要)?|无需|别)再?(?:提前)?提醒我?了?/);
  if (no) return { rest: without(no[0]), reminders: [] };
  const early = clause.match(/提前(.*?(?:分钟|小时|天|周))提醒我?(?:一下)?/);
  const leads = early ? readLeads(early[1]) : [];
  if (early && leads.length > 0) return { rest: without(early[0]), reminders: leads };
  const plain = clause.match(/(?:记得|别忘了)?(?:(?:到点|到时候?)(?:提醒我?|叫我)|提醒我|提醒(?=$|一下))(?:一下)?|设个闹钟/);
  return plain && { rest: without(plain[0]), reminders: [0] };
}

function field(key: string, label: string, type: CardField["type"], value: unknown, text: string, before?: [unknown, string]): CardField {
  return { key, label, type, value, text, before: before?.[0] ?? null, before_text: before?.[1] ?? null };
}

const KIND_NAME: Record<TodoKind, string> = { todo: "待办", event: "日程" };

/** 卡片上逐个写：「准时、提前 15 分钟」 */
const remindersText = (reminders: number[]) =>
  reminders.map((m) => (m === 0 ? "准时" : `提前 ${leadText(m)}`)).join("、") || "不提醒";
const remindField = (reminders: number[], before?: number[]) =>
  field("reminders", "提醒", "choice", reminders, remindersText(reminders), before && [before, remindersText(before)]);
const timeField = (schedule: Schedule, now: Date, before?: Schedule) =>
  field("schedule", "时间", "schedule", schedule, formatSchedule(schedule, now), before && [before, formatSchedule(before, now)]);
const colorField = (color: string) =>
  field("color", "颜色", "color", color, color === DEFAULT_EVENT_COLOR ? "湖蓝" : color);

/** 新建一条。起止都有的是日程，默认湖蓝；没说提醒就没有那一行，没有日期的也提醒不了。 */
function newItem(id: string, title: string, schedule: Schedule | null, now: Date, asked?: number[]): CardItem {
  const side = (s: Schedule["start"] | undefined) => s?.day && s.day + (s.time ? `T${s.time}` : "");
  const kind: TodoKind = schedule?.start ? "event" : "todo";
  const reminders = schedule || asked?.length === 0 ? asked : undefined;
  const remind = reminders?.length ? String(reminders) : null;
  return {
    item_id: id, action: "todo.create", object: KIND_NAME[kind], verb: "新建", title, target_id: null,
    fields: [
      field("title", "标题", "text", title, title),
      ...(schedule ? [timeField(schedule, now)] : []),
      ...(kind === "event" ? [colorField(DEFAULT_EVENT_COLOR)] : []),
      ...(reminders ? [remindField(reminders)] : []),
    ],
    url: kind === "event"
      ? link("new/event", {
          title, start: side(schedule!.start), end: side(schedule!.end), all_day: schedule!.all_day ? "1" : null,
          color: DEFAULT_EVENT_COLOR, remind,
        })
      : link("new/todo", { title, due: side(schedule?.end), remind }),
  };
}

function editItem(id: string, todo: FakeTodo, fields: CardField[]): CardItem {
  return {
    item_id: id, action: "todo.update", object: KIND_NAME[todo.kind], verb: "修改", title: todo.title, target_id: todo.id,
    fields, url: link(`todo/${encodeURIComponent(todo.id)}`),
  };
}

const moveItem = (id: string, todo: FakeTodo, schedule: Schedule, now: Date) =>
  editItem(id, todo, [timeField(schedule, now, todo.schedule)]);

/** 和现在一样的不用改 */
const remindChange = (todo: FakeTodo, reminders: number[]) =>
  String(todo.reminders) === String(reminders) ? [] : [remindField(reminders, todo.reminders)];

/** 给草稿里的一条换上提醒。特殊日只认「提前」，示例里都当成提前 1 天。 */
function setReminders(item: CardItem, reminders: number[], { now, todos }: FakeContext): CardItem {
  if (item.object === "特殊日") {
    return !reminders.some((m) => m > 0) ? item
      : { ...item, fields: item.fields.map((f) => (f.key === "remind" ? { ...f, value: 1, text: "提前 1 天 9:00" } : f)) };
  }
  if (item.action === "todo.create") return newItem(item.item_id, item.title, scheduleOf(item), now, reminders);
  const todo = todos.find((t) => t.id === item.target_id);
  return todo ? { ...item, fields: [...item.fields.filter((f) => f.key !== "reminders"), ...remindChange(todo, reminders)] } : item;
}

/** 换类型：时间按面板的办法换算，没有到期时间的从今天下一个整点起一小时。 */
function switchItem(id: string, todo: FakeTodo, kind: TodoKind, now: Date): CardItem {
  const clock = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const schedule = convertSchedule(todo.schedule, kind) ?? presetSchedule(isoDay(now), clock);
  return editItem(id, todo, [
    field("kind", "类型", "choice", kind, KIND_NAME[kind], [todo.kind, KIND_NAME[todo.kind]]),
    timeField(schedule, now, todo.schedule),
    ...(kind === "event" ? [colorField(todo.color ?? DEFAULT_EVENT_COLOR)] : []),
  ]);
}

/** 从到期时间起一小时。 */
const hour = (schedule: Schedule) => (schedule.end?.time ? convertSchedule(schedule, "event")! : schedule);

/** 改期：日程还是一小时，没说几点的钟点不变；待办还是一个到期时间。 */
function reschedule(before: Schedule, next: Schedule): Schedule {
  if (next.start || !before.start || !next.end?.day) return next;
  return convertSchedule(dueAt(next.end.day, next.end.time ?? before.start.time), "event")!;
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
  text.split(/[，。；、\n,;]/).map((s) => s.trim().replace(/^(另外|还有|然后|顺便|再加)\s*/, "")).filter(Boolean);

function readItems(text: string, context: FakeContext, base: CardItem[]): CardItem[] {
  const { now, id, todos } = context;
  const items = [...base];
  const alike = (title: string, name: string) => title.includes(name) || name.includes(title);
  // 都对得上时，取最短、也就是最贴近的那条
  const known = (name: string) => todos.filter((t) => alike(t.title, name)).sort((a, b) => a.title.length - b.title.length)[0];
  for (const clause of clausesOf(text)) {
    const [, changed, kind] = clause.match(/^把?(.+?)(?:改成|换成)(日程|待办)$/) ?? [];
    if (kind) {
      const todo = known(changed);
      const to = kind === "日程" ? "event" : "todo";
      if (todo && todo.kind !== to) items.push(switchItem(id(), todo, to, now));
      continue;
    }
    const [, name, when] = clause.match(/^把?(.+?)(?:改到|挪到)(.+)$/) ?? [];
    if (name) {
      const index = items.findIndex((item) => alike(item.title, name));
      const todo = known(name);
      const before = index >= 0 ? scheduleOf(items[index]) : todo?.schedule;
      const next = readTime(when, now, before?.start?.day ?? before?.end?.day ?? undefined).schedule;
      if (!next) continue;
      const moved = reschedule(before ?? NO_SCHEDULE, next);
      if (index >= 0) {
        const old = items[index];
        items[index] = old.target_id
          ? moveItem(old.item_id, todos.find((t) => t.id === old.target_id)!, moved, now)
          : newItem(old.item_id, old.title, moved, now, old.fields.find((f) => f.key === "reminders")?.value as number[] | undefined);
      } else if (todo) {
        items.push(moveItem(id(), todo, moved, now));
      }
      continue;
    }
    const asked = readRemind(clause);
    const rest = asked?.rest ?? clause;
    const { title, schedule } = readTime(rest, now);
    if (asked) {
      // 带着时间的是新的一条；「取消明天体检的提醒」里的时间只是在说哪一条
      const who = asked.cancel || !schedule ? title.replace(/^的/, "") : "";
      const index = !rest ? items.length - 1 : who ? items.findIndex((item) => alike(item.title, who)) : -1;
      const todo = who && index < 0 ? known(who) : undefined;
      if (index >= 0) items[index] = setReminders(items[index], asked.reminders, context);
      else if (todo) {
        const fields = remindChange(todo, asked.reminders);
        if (fields.length > 0) items.push(editItem(id(), todo, fields));
      }
      if (index >= 0 || todo || asked.cancel || !rest) continue;
    }
    const special = specialDay(rest, context);
    if (special) {
      items.push(asked ? setReminders(special, asked.reminders, context) : special);
      continue;
    }
    const named = title.replace(/^跟/, "和");
    if (named) items.push(newItem(id(), named, schedule && /开会|会议/.test(named) ? hour(schedule) : schedule, now, asked?.reminders));
  }
  // 提醒改回原样的，没有要改的了
  return items.filter((item) => item.fields.length > 0);
}

function meeting({ now, id }: FakeContext): CardItem[] {
  const day = dayOf("明天", now);
  return [
    newItem(id(), "改完开题报告", dueAt(day, "15:00"), now),
    newItem(id(), "去体检", dueAt(dayOf("周五", now)), now),
    newItem(id(), "和导师开会", hour(dueAt(day, "15:00")), now),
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
