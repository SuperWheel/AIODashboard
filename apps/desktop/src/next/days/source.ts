import { invoke } from "@tauri-apps/api/core";
import type { DayInput, DaysSource, SpecialDay } from "./types";

/** 后端的 SpecialDayView（变更包 013），只列用到的字段。 */
interface DayRecord extends Omit<SpecialDay, "date" | "note"> {
  /** 对应前端的 date */
  day: string;
  notes: string;
  home_rank: number | null;
}

const toDay = ({ id, kind, name, day, repeat, color, notes, reminders, source, source_readonly }: DayRecord): SpecialDay => ({
  id, kind, name, date: day, repeat, color, note: notes || null, reminders, source, source_readonly,
});

const toParams = ({ date, note, ...rest }: Partial<DayInput>) => ({
  ...rest,
  ...(date !== undefined && { day: date }),
  ...(note !== undefined && { notes: note ?? "" }),
});

export const tauriDaysSource: DaysSource = {
  async list() {
    const records = await invoke<DayRecord[]>("special_day_list");
    const picked = records
      .filter((r) => r.home_rank !== null)
      .sort((a, b) => a.home_rank! - b.home_rank! || a.id.localeCompare(b.id));
    return {
      days: records.map(toDay),
      order: records.map((r) => r.id),
      home_picks: picked.length > 0 ? picked.map((r) => r.id) : null,
    };
  },
  setOrder: async (ids) => void (await invoke("special_day_reorder", { ids })),
  setHomePicks: async (ids) => void (await invoke("special_day_set_home", { ids: ids ?? [] })),
  remove: async (ids) => void (await invoke("special_day_set_deleted", { ids, deleted: true })),
  create: async (input) => void (await invoke("special_day_create", { params: toParams(input) })),
  edit: async (id, { kind: _, ...patch }) =>
    void (await invoke("special_day_edit", { id, patch: toParams(patch) })),
};
