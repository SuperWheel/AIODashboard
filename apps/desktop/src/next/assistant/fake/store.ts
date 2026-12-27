import type { Schedule } from "../../api/types";
import type { TodoSource } from "../../api/source";
import type { DaysSource, SpecialDay } from "../../days/types";
import { ACCENTS, DEFAULTS } from "../../settings/preferences";
import type { Preferences } from "../../settings/types";
import { NO_SCHEDULE } from "../../model/schedule";
import type { CardItem } from "../client";

export interface FakeTodo {
  id: string;
  title: string;
  schedule: Schedule;
}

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
      if (item.object !== "待办") return async () => null;
      const id = item.target_id ?? item.item_id;
      const before = todos.get(id);
      if (item.target_id && !before) throw { code: "conflict", message: "这条待办已经不在了，重新说一遍吧。" };
      const after = { id, title: item.title, schedule: (valueOf(item, "schedule") as Schedule | null) ?? NO_SCHEDULE };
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
    { id: "report", title: "改完开题报告", schedule: { start: null, end: { day: day(1), time: "15:00" }, all_day: false } },
    { id: "exam", title: "去体检", schedule: { start: { day: day(3), time: null, period: "morning" }, end: null, all_day: false } },
    { id: "exam-report", title: "取体检报告", schedule: { start: { day: day(9), time: null, period: null }, end: null, all_day: false } },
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
      const schedule = (valueOf(item, "schedule") as Schedule | null) ?? NO_SCHEDULE;
      if (!item.target_id) {
        const { id } = await todo.create({ title: item.title, schedule });
        return async () => {
          const now = await todo.show(id);
          if (now.title !== item.title || !same(now.schedule, schedule)) return CHANGED;
          await todo.setDeleted(id, true);
          return null;
        };
      }
      const id = item.target_id;
      const before = (await todo.show(id)).schedule;
      await todo.edit(id, { schedule });
      return async () => {
        if (!same((await todo.show(id)).schedule, schedule)) return CHANGED;
        await todo.edit(id, { schedule: before });
        return null;
      };
    },
  };
}
