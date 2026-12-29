import type { Schedule, Todo } from "../../api/types";
import type { TodoSource } from "../../api/source";
import type { DaysSource, SpecialDay } from "../../days/types";
import { ACCENTS, DEFAULTS } from "../../settings/preferences";
import type { Preferences } from "../../settings/types";
import { DEFAULT_EVENT_COLOR } from "../../days/color";
import { dueAt, firstDay, NO_SCHEDULE } from "../../model/schedule";
import type { CardItem } from "../client";

export type FakeTodo = Pick<Todo, "id" | "title" | "kind" | "schedule" | "reminders" | "color">;

/** 有日期的带一个「准时」。 */
export const fakeTodo = (id: string, title: string, schedule: Schedule): FakeTodo =>
  ({ id, title, kind: "todo", schedule, reminders: firstDay(schedule) ? [0] : [], color: null });

/** 示例后端把确认过的内容写到哪里。 */
export interface FakeStore {
  todos(): Promise<FakeTodo[]>;
  preferences(): Preferences;
  /** 写入一条，返回怎么撤销。撤销时给出文字表示没能还原，以及为什么 */
  write(item: CardItem): Promise<() => Promise<string | null>>;
}

const CHANGED = "之后又改过了";
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const valueOf = (item: CardItem, key: string) => item.fields.find((f) => f.key === key)?.value;
/** 卡片上写了的几项；没写的不在里面 */
const todoOf = (item: CardItem) =>
  Object.fromEntries(item.fields.filter((f) => ["kind", "schedule", "reminders", "color"].includes(f.key)).map((f) => [f.key, f.value])) as
    Partial<Pick<FakeTodo, "kind" | "schedule" | "reminders" | "color">>;
/** 新建的日程，类型写在 object 里 */
const newTodo = (item: CardItem): FakeTodo => {
  const event = item.object === "日程";
  const base = fakeTodo(item.item_id, item.title, todoOf(item).schedule ?? NO_SCHEDULE);
  return { ...base, kind: event ? "event" : "todo", color: event ? DEFAULT_EVENT_COLOR : null, ...todoOf(item) };
};
const settingOf = (item: CardItem) =>
  Object.fromEntries(item.fields.map((f) =>
    [f.key, f.key === "accent" ? ACCENTS.find((a) => a.color === f.value)?.key : f.value],
  )) as Partial<Preferences>;

/** 只记在内存里。 */
export function memoryStore(initial: FakeTodo[] = []): FakeStore {
  const todos = new Map(initial.map((t) => [t.id, t]));
  let preferences = DEFAULTS;
  return {
    todos: async () => [...todos.values()],
    preferences: () => preferences,
    async write(item) {
      if (item.object === "设置") {
        const before = preferences;
        preferences = { ...preferences, ...settingOf(item) };
        return async () => {
          preferences = before;
          return null;
        };
      }
      if (item.object !== "待办" && item.object !== "日程") return async () => null;
      const id = item.target_id ?? item.item_id;
      const before = todos.get(id);
      if (item.target_id && !before) throw { code: "conflict", message: "这条待办已经不在了，重新说一遍吧。" };
      const after = before ? { ...before, title: item.title, ...todoOf(item) } : newTodo(item);
      todos.set(id, after);
      return async () => {
        if (!same(todos.get(id), after)) return CHANGED;
        if (before) todos.set(id, before);
        else todos.delete(id);
        return null;
      };
    },
  };
}

const day = (offset: number) => {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

/** 独立演示页用的几条待办，好让改期、搜索和跳转有东西可找。 */
export const demoStore = () =>
  memoryStore([
    fakeTodo("report", "改完开题报告", dueAt(day(1), "15:00")),
    fakeTodo("exam", "去体检", dueAt(day(3))),
    fakeTodo("exam-report", "取体检报告", dueAt(day(9))),
  ]);

/** 写进外壳正在用的示例数据，确认之后各页都看得到。 */
export function sourceStore({ todo, days, preferences, savePreferences }: {
  todo: TodoSource;
  days: DaysSource;
  preferences(): Preferences;
  savePreferences(next: Preferences): void;
}): FakeStore {
  return {
    todos: async () => [...(await todo.range()), ...(await todo.undated())].filter((t) => t.status === "open"),
    preferences,
    async write(item) {
      if (item.object === "设置") {
        const patch = settingOf(item);
        const before = preferences();
        savePreferences({ ...before, ...patch });
        return async () => {
          const undo = Object.fromEntries(Object.keys(patch).map((key) => [key, before[key as keyof Preferences]]));
          savePreferences({ ...preferences(), ...undo });
          return null;
        };
      }
      if (item.object === "特殊日") {
        const known = new Set((await days.list()).days.map((d) => d.id));
        const kind = valueOf(item, "kind") as SpecialDay["kind"];
        await days.create({
          kind,
          name: item.title,
          date: valueOf(item, "date") as string,
          repeat: kind === "countdown" ? "none" : "yearly",
          color: valueOf(item, "color") as string,
          note: null,
          reminders: [{ days_before: valueOf(item, "remind") as number, time: "09:00" }],
        });
        const added = (await days.list()).days.find((d) => !known.has(d.id));
        return async () => {
          if (added) await days.remove([added.id]);
          return null;
        };
      }
      if (!item.target_id) {
        const { title, kind, schedule, reminders, color } = newTodo(item);
        // 存进去的写法可能和卡片上的不同，之后有没有改过按存的比
        const saved = await todo.create({ title, kind, schedule, reminders, ...(color && { color }) });
        return async () => {
          if (!same(kept(await todo.show(saved.id)), kept(saved))) return CHANGED;
          await todo.setDeleted(saved.id, true);
          return null;
        };
      }
      const id = item.target_id;
      const before = kept(await todo.show(id));
      const saved = kept(await todo.edit(id, patchOf(todoOf(item))));
      return async () => {
        if (!same(kept(await todo.show(id)), saved)) return CHANGED;
        await todo.edit(id, patchOf(before));
        return null;
      };
    },
  };
}

/** 助手会改到的几项，撤销前拿来比 */
const kept = ({ title, kind, schedule, reminders, color }: FakeTodo) => ({ title, kind, schedule, reminders, color });
/** 待办没有颜色，不用传 */
const patchOf = ({ color, ...rest }: Partial<Omit<FakeTodo, "id">>) => ({ ...rest, ...(color && { color }) });
