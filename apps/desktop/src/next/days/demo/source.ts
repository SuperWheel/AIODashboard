import { DEMO_TODAY } from "../../api/demoCalendar";
import type { DaysSnapshot, DaysSource, SpecialDay } from "../types";

export { DEMO_TODAY };

const mine = { source: "aiolist", source_readonly: false } as const;
const yearly = { ...mine, repeat: "yearly", note: null, reminders: [{ days_before: 0, time: "09:00" }] } as const;
const once = { ...mine, repeat: "none", note: null, reminders: [{ days_before: 0, time: "09:00" }] } as const;

const DAYS: readonly (Omit<SpecialDay, "reminders"> & { reminders: readonly { days_before: number; time: string }[] })[] = [
  { ...yearly, id: "together", kind: "anniversary", name: "在一起", date: "2023-12-27", color: "#C4588F", note: "去吃第一次约会的那家店。" },
  {
    ...yearly, id: "mom", kind: "birthday", name: "妈妈生日", date: "1974-12-31", color: "#C08424",
    note: "记得订蛋糕，她喜欢栗子味的。",
    reminders: [{ days_before: 1, time: "09:00" }, { days_before: 0, time: "09:00" }],
  },
  {
    ...once, id: "defense", kind: "countdown", name: "开题答辩", date: "2027-03-15", color: "#4C97D8",
    note: "开题报告初稿一月底前发给导师。",
    reminders: [{ days_before: 3, time: "10:00" }, { days_before: 0, time: "10:00" }],
  },
  { ...once, id: "spring", kind: "countdown", name: "春节", date: "2027-02-06", color: "#C08424" },
  { ...yearly, id: "dad", kind: "birthday", name: "爸爸生日", date: "1972-02-07", color: "#087F5B", source: "system" },
  { ...yearly, id: "grandma", kind: "birthday", name: "奶奶生日", date: "1945-05-01", color: "#C4588F", source: "system", source_readonly: true },
  { ...yearly, id: "job", kind: "anniversary", name: "入职", date: "2025-07-17", color: "#5F6875" },
  { ...once, id: "cpa", kind: "countdown", name: "CPA 考试", date: "2027-08-28", color: "#6A4FBE" },
];

export function demoDays(): SpecialDay[] {
  return DAYS.map((d) => ({ ...d, reminders: d.reminders.map((r) => ({ ...r })) }));
}

/** 示例数据，只存在内存里。failing 用来看写入失败后的恢复。 */
export function createDemoDays(
  initial: Partial<DaysSnapshot> = {},
  failing: () => boolean = () => false,
): DaysSource {
  const days = initial.days ?? demoDays();
  let state: DaysSnapshot = {
    days,
    order: initial.order ?? days.map((d) => d.id),
    home_picks: initial.home_picks ?? null,
  };
  let created = 0;
  const write = async (next: Partial<DaysSnapshot>) => {
    if (failing()) throw new Error("示例：写入失败");
    state = { ...state, ...next };
  };
  return {
    list: async () => structuredClone(state),
    setOrder: (order) => write({ order }),
    setHomePicks: (home_picks) => write({ home_picks }),
    remove: (ids) => write({ days: state.days.filter((d) => !ids.includes(d.id)) }),
    create: (input) => {
      const id = `day-${++created}`;
      return write({ days: [...state.days, { ...input, ...mine, id }], order: [...state.order, id] });
    },
    edit: (id, patch) =>
      write({ days: state.days.map((d) => (d.id === id ? { ...d, ...patch } : d)) }),
  };
}
