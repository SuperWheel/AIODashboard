import { createContext, useContext, useEffect, useState } from "react";
import type { SpecialDay } from "../days/types";
import { todoIds } from "../model/repeat";
import { showNotice } from "../shell/Notice";
import { exportingOf } from "./exporting";
import type { ItemRef } from "./exportTypes";
import { keepsOriginal, originalsText } from "./exportText";
import type { SystemSource } from "./types";

/** 查得慢就按普通待办删，不拦着用户 */
export const LOOKUP_MS = 1000;

export interface OriginalCheck {
  /** 删除确认里补的话，没有就是空字符串 */
  detail: string;
  /** 待办删掉之后调用：把用户刚确认过的原日程也删掉 */
  after: () => Promise<void>;
}
export interface Originals {
  /** ids 是待办的编号。查不到、出错、超时都当普通待办 */
  check(ids: string[]): Promise<OriginalCheck>;
  /** 要删的特殊日。从系统日历读入的，原来的日程也会删；来自只读日历的不会 */
  checkDays(days: DaySource[]): Promise<OriginalCheck>;
}

const PLAIN: OriginalCheck = { detail: "", after: async () => {} };
const NONE: Originals = { check: async () => PLAIN, checkDays: async () => PLAIN };

export type DaySource = Pick<SpecialDay, "id" | "source" | "source_readonly">;
interface Found {
  id: string;
  note: string | null;
}

export function createOriginals(source: SystemSource, notice: (text: string) => void = showNotice): Originals {
  const lookup = async (kind: ItemRef["kind"], id: string): Promise<Found | null> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const slow = new Promise<null>((done) => { timer = setTimeout(done, LOOKUP_MS, null); });
    const info = await Promise.race([source.exportItem(kind, id).catch(() => null), slow]);
    clearTimeout(timer);
    return info?.origin === "system" ? { id, note: info.note } : null;
  };
  const answer = (kind: ItemRef["kind"], total: number, found: Found[]): OriginalCheck => {
    if (found.length === 0) return PLAIN;
    const items = found.filter((item) => !keepsOriginal(item)).map(({ id }): ItemRef => ({ kind, id }));
    return {
      detail: originalsText(total, found, kind === "special_day"),
      async after() {
        if (items.length === 0) return;
        try {
          exportingOf(source).accept(await source.confirmDeletes(items));
        } catch {
          const what = kind === "special_day" ? "特殊日" : "待办";
          notice(`${what}删了，系统日历里原来的日程没有删成，可以到「连接」里的系统日历再删`);
        }
      },
    };
  };
  return {
    async check(ids) {
      const found = await Promise.all(ids.map((id) => lookup("todo", id)));
      return answer("todo", ids.length, found.filter((item) => item !== null));
    },
    async checkDays(days) {
      const found = days.filter((day) => day.source === "system").map(async ({ id, source_readonly }) =>
        source_readonly ? { id, note: "calendar_readonly" } : await lookup("special_day", id) ?? { id, note: null });
      return answer("special_day", days.length, await Promise.all(found));
    },
  };
}

/** 三处删待办的确认都要查，从外壳往下传一份 */
export const OriginalsContext = createContext<Originals>(NONE);

/** 确认窗用：keys 是等着删的 TaskItem.id，null 是没有。查完之前返回 null，窗先不开。 */
export function useOriginalCheck(keys: string[] | null): OriginalCheck | null {
  const originals = useContext(OriginalsContext);
  const wanted = keys && todoIds(keys).join("\n");
  const [done, setDone] = useState<{ wanted: string; result: OriginalCheck } | null>(null);
  useEffect(() => {
    if (!wanted) return setDone(null);
    let live = true;
    void originals.check(wanted.split("\n")).then((result) => live && setDone({ wanted, result }));
    return () => {
      live = false;
    };
  }, [originals, wanted]);
  return done && done.wanted === wanted ? done.result : null;
}
