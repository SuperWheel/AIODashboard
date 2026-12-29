import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { TodoSource } from "../api/source";
import type { Tag } from "../api/types";
import { todoIds, todoRef } from "../model/repeat";
import { applyDeleted, applyDone } from "../model/tasks";
import type { TaskItem } from "../model/types";
import { showNotice } from "../shell/Notice";
import { singleFlight } from "./singleFlight";
import { usePoll } from "./usePoll";

const POLL_MS = 4000;

export interface TaskPage {
  tasks: TaskItem[];
  tags: Tag[];
}

export interface TaskList {
  /** null = 还没读到过 */
  tasks: TaskItem[] | null;
  tags: Tag[];
  failed: boolean;
  /** 每写成功一次加一，依赖写入结果的其他读取可以跟着重读 */
  writes: number;
  reload: () => void;
  /** 这两个收的是 TaskItem.id。after 在删成之后调用 */
  toggleDone: (key: string, done: boolean) => void;
  remove: (keys: string[], after?: () => void) => void;
}

/** 还没被服务端数据确认的改动。settled = 写入已成功，等下一次读取来接手。 */
interface Pending {
  change: { done: boolean } | "deleted";
  settled: boolean;
}

/** 标签读不到只是少一枚胶囊，不能让整页读不出来。 */
export function loadTags(source: TodoSource): Promise<Tag[]> {
  return source.tags().catch(() => []);
}

/**
 * 一页任务的读取、勾选和删除，总览和待办页共用。
 * load 的引用必须固定（写在组件外面）。
 */
export function useTaskList(
  load: (source: TodoSource, today: string) => Promise<TaskPage>,
  source: TodoSource,
  today: string,
  active: boolean,
  refreshKey: number,
): TaskList {
  // 服务端数据和本地改动分两层放：写入失败时撤掉改动即可，延期天数这类信息不会丢
  const [loaded, setLoaded] = useState<(TaskPage & { day: string }) | null>(null);
  const [pending, setPending] = useState<ReadonlyMap<string, Pending>>(new Map());
  const [failed, setFailed] = useState(false);
  const [writes, setWrites] = useState(0);

  // 读取可能在换日或卸载之后才轮到，必须用当时的日期，而不是发起时的
  const current = useRef({ source, today, pending });
  current.current = { source, today, pending };
  const alive = useRef(false);

  const [read] = useState(() =>
    singleFlight(async () => {
      if (!alive.current) return;
      const { source: from, today: day, pending: before } = current.current;
      try {
        const page = await load(from, day);
        if (!alive.current) return;
        setLoaded({ ...page, day });
        setFailed(false);
        // 只撤掉读取开始前就写成功的改动；同一条之后又点过的是新对象，保留
        setPending((now) => {
          const next = new Map([...now].filter(([id, p]) => !(p.settled && before.get(id) === p)));
          return next.size === now.size ? now : next;
        });
      } catch (e) {
        console.error("[next] 读取待办失败", e);
        if (alive.current) setFailed(true);
      }
    }),
  );

  // 必须排在 usePoll 之前：首次读取要看到 alive = true
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  usePoll(read, POLL_MS, active, [source, today, refreshKey]);

  // 写成功的改动进入 state 之后再读，读取才知道可以撤掉哪些
  useEffect(() => {
    if (writes > 0) read(true);
  }, [writes, read]);

  // 写入排队执行：连续点「完成、取消」时，最后落库的一定是最后一次点的
  const queue = useRef<Promise<void>>(Promise.resolve());
  const write = useCallback(
    (ids: string[], change: Pending["change"], run: () => Promise<unknown>, failure: string) => {
      const mine: Pending = { change, settled: false };
      setPending((now) => new Map([...now, ...ids.map((id) => [id, mine] as const)]));
      const finish = (ok: boolean) =>
        setPending((now) => {
          const next = new Map(now);
          for (const id of ids) {
            if (now.get(id) !== mine) continue;
            if (ok) next.set(id, { change, settled: true });
            else next.delete(id);
          }
          return next;
        });
      queue.current = queue.current.then(async () => {
        try {
          await run();
          finish(true);
          setWrites((n) => n + 1);
        } catch (e) {
          console.error("[next] 更新待办失败", e);
          finish(false);
          showNotice(failure);
          read(true);
        }
      });
    },
    [read],
  );

  const toggleDone = useCallback(
    (key: string, done: boolean) =>
      write([key], { done }, () => {
        const { id, occurrence } = todoRef(key);
        return source.setDone(id, done, occurrence);
      },
        done ? "没能标记完成，已恢复原样" : "没能取消完成，已恢复原样"),
    [source, write],
  );
  const remove = useCallback(
    (keys: string[], after?: () => void) =>
      write(keys, "deleted", async () => {
        await source.setDeletedMany(todoIds(keys), true);
        after?.();
      }, "没能删除，已恢复原样"),
    [source, write],
  );

  const tasks = useMemo(() => {
    // 跨过零点后，昨天的列表不能冒充今天的
    if (loaded?.day !== today) return null;
    const deleted = new Set<string>();
    let list = loaded.tasks;
    for (const [id, { change }] of pending) {
      if (change === "deleted") deleted.add(id);
      else list = applyDone(list, id, change.done);
    }
    return applyDeleted(list, deleted);
  }, [loaded, pending, today]);

  return {
    tasks,
    tags: loaded?.tags ?? [],
    failed,
    writes,
    reload: useCallback(() => read(true), [read]),
    toggleDone,
    remove,
  };
}
