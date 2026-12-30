import { createContext, useContext, useEffect, useState } from "react";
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
}

const PLAIN: OriginalCheck = { detail: "", after: async () => {} };
const NONE: Originals = { check: async () => PLAIN };

export function createOriginals(source: SystemSource, notice: (text: string) => void = showNotice): Originals {
  const lookup = async (id: string) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const slow = new Promise<null>((done) => { timer = setTimeout(done, LOOKUP_MS, null); });
    const info = await Promise.race([source.exportItem("todo", id).catch(() => null), slow]);
    clearTimeout(timer);
    return info?.origin === "system" ? { id, note: info.note } : null;
  };
  return {
    async check(ids) {
      const found = (await Promise.all(ids.map(lookup))).filter((item) => item !== null);
      if (found.length === 0) return PLAIN;
      const items = found.filter((item) => !keepsOriginal(item)).map(({ id }): ItemRef => ({ kind: "todo", id }));
      return {
        detail: originalsText(ids.length, found),
        async after() {
          if (items.length === 0) return;
          try {
            exportingOf(source).accept(await source.confirmDeletes(items));
          } catch {
            notice("待办删了，系统日历里原来的日程没有删成，可以到「连接」里的系统日历再删");
          }
        },
      };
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
