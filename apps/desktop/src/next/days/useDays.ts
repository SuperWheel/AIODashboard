import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { showNotice } from "../shell/Notice";
import { arrange, homeIds, pastIds } from "./arrange";
import type { DaysSnapshot, DaysSource, DayView } from "./types";

export interface DaysModel {
  status: "loading" | "ready" | "failed";
  /** 全部，按显示顺序 */
  all: DayView[];
  /** 首页显示的几张，按显示顺序 */
  home: DayView[];
  /** 用户手动选的首页卡片；null = 没选过 */
  picks: string[] | null;
  reload(): void;
  reorder(ids: string[]): void;
  pickHome(ids: string[] | null): void;
  /** done 在删成之后调用 */
  remove(ids: string[], done?: () => void): void;
}

/** 总览和全部特殊日页共用一份：在外面调用一次，两边都传进去。 */
export function useDays(source: DaysSource, today: string, refreshKey = 0): DaysModel {
  const [snapshot, setSnapshot] = useState<DaysSnapshot | null>(null);
  const [failed, setFailed] = useState(false);
  // 读写排成一队；本地改过之后，更早发出的读取结果作废
  const queue = useRef<Promise<void>>(Promise.resolve());
  const version = useRef(0);
  const alive = useRef(0);

  const reload = useCallback(() => {
    const life = alive.current;
    queue.current = queue.current.then(async () => {
      const seen = version.current;
      try {
        const next = await source.list();
        if (alive.current !== life) return;
        // 读取途中又改过：队伍后面那次写入完成后会再读一次
        if (version.current !== seen) return;
        setSnapshot(next);
        setFailed(false);
      } catch (e) {
        console.error("[next] 读取特殊日失败", e);
        if (alive.current === life) setFailed(true);
      }
    });
  }, [source]);

  const change = useCallback(
    (patch: (s: DaysSnapshot) => DaysSnapshot, write: () => Promise<void>, sorry: string) => {
      version.current += 1;
      setSnapshot((s) => s && patch(s));
      queue.current = queue.current.then(async () => {
        try {
          await write();
        } catch (e) {
          console.error("[next] 保存特殊日失败", e);
          showNotice(sorry);
        }
      });
      // 成功时拿到最新的一份，失败时恢复原样
      reload();
    },
    [reload],
  );

  useEffect(() => {
    alive.current += 1;
    reload();
    return () => {
      alive.current += 1;
    };
  }, [reload, refreshKey]);

  const reorder = useCallback(
    (order: string[]) =>
      change((s) => ({ ...s, order }), () => source.setOrder(order), "没能保存顺序，已恢复原样"),
    [change, source],
  );
  const pickHome = useCallback(
    (home_picks: string[] | null) =>
      change((s) => ({ ...s, home_picks }), () => source.setHomePicks(home_picks), "没能保存首页显示，已恢复原样"),
    [change, source],
  );
  const remove = useCallback(
    (ids: string[], done?: () => void) =>
      change(
        (s) => ({ ...s, days: s.days.filter((d) => !ids.includes(d.id)) }),
        async () => {
          await source.remove(ids);
          done?.();
        },
        "没能删除，已恢复原样",
      ),
    [change, source],
  );

  return useMemo(() => {
    const all = snapshot ? arrange(snapshot, today) : [];
    const byId = new Map(all.map((v) => [v.day.id, v]));
    const picks = snapshot?.home_picks?.some((id) => byId.has(id))
      ? snapshot.home_picks.filter((id) => byId.has(id))
      : null;
    return {
      status: snapshot ? "ready" : failed ? "failed" : "loading",
      all,
      home: homeIds([...byId.keys()], picks, pastIds(all)).map((id) => byId.get(id)!),
      picks,
      reload,
      reorder,
      pickHome,
      remove,
    };
  }, [snapshot, failed, today, reload, reorder, pickHome, remove]);
}
