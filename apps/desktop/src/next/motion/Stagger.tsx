import { useContext, useLayoutEffect, useRef, type ComponentPropsWithoutRef, type Key } from "react";
import { animateTo, type MotionHandle } from "./animate";
import { useReducedMotion } from "./MotionRoot";
import { cellGroups, enterDelay, enterMotion, PageEntryContext, type CellOrder } from "./pages";
import { DURATION, EASE } from "./tokens";
import "./pages.css";

const entered = new Set<string>();

export function resetEnter(id?: string) {
  if (id === undefined) entered.clear();
  else entered.delete(id);
}

type DivProps = ComponentPropsWithoutRef<"div">;
export type EnterStaggerProps = DivProps & { id: string; ready?: boolean; selector?: string };
export type StaggerCellsProps = DivProps & {
  playKey: Key;
  order: CellOrder;
  columns?: number;
  inView?: boolean;
};

// 等待异步挂载，命中第一批内容后立即停止监听。
function withTargets(root: Element, selector: string | undefined, play: (items: Element[]) => void) {
  const find = () => {
    const items = Array.from(selector ? root.querySelectorAll(selector) : root.children);
    if (!items.length) return false;
    play(items);
    return true;
  };
  if (find()) return;
  const observer = new MutationObserver(() => {
    if (find()) observer.disconnect();
  });
  observer.observe(root, { childList: true, subtree: !!selector });
  return () => observer.disconnect();
}

function usePlayback(disabled: boolean) {
  const running = useRef<MotionHandle[]>([]);
  const played = useRef<Key>();
  useLayoutEffect(() => {
    if (disabled) running.current.forEach(handle => handle.cancel());
  }, [disabled]);
  useLayoutEffect(() => () => {
    running.current.forEach(handle => handle.cancel());
    running.current = [];
    played.current = undefined;
  }, []);
  return { running, played };
}

/** 本次会话仅首次就绪时错峰进场。例：<EnterStagger id="todo" ready={loaded}>{cards}</EnterStagger> */
export function EnterStagger({ id, ready = true, selector, ...props }: EnterStaggerProps) {
  const node = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const entry = useContext(PageEntryContext);
  // 切走时页面会撤掉 ready，让已开始的卡片随整页滑完。
  const { running, played } = usePlayback(reduced || (!ready && entry !== false));
  // 严格模式会在同一实例上重装副作用，仍允许首次播放。
  const owner = useRef<string>();
  useLayoutEffect(() => {
    if (entry === false || !ready || !node.current || played.current === id) return;
    if (entered.has(id) && owner.current !== id) return;
    return withTargets(node.current, selector, items => {
      if (entered.has(id) && owner.current !== id) return;
      entered.add(id);
      owner.current = id;
      played.current = id;
      if (reduced) return;
      const { duration, ...start } = enterMotion(entry, performance.now());
      running.current = items.map((el, i) => animateTo(el, [start, {}], {
        duration, delay: enterDelay(i, items.length), easing: EASE.out,
      }));
    });
  }, [id, ready, selector, entry, reduced, running, played]);

  return <div {...props} ref={node} />;
}

/** 热力格按对角线或顺序进场。例：<StaggerCells playKey={year} order="diagonal" columns={53}>{cells}</StaggerCells> */
export function StaggerCells({ playKey, order, columns = 7, inView = false, ...props }: StaggerCellsProps) {
  const node = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const { running, played } = usePlayback(reduced);

  useLayoutEffect(() => {
    const root = node.current;
    if (!root || played.current === playKey) return;
    const start = () => withTargets(root, undefined, items => {
      played.current = playKey;
      if (reduced) return;
      const frames = [{ opacity: 0, scale: 0.6 }, {}];
      running.current = cellGroups(items.length, order, columns).flatMap(({ indices, delay }) => {
        const timing = { duration: DURATION.base, delay, easing: EASE.out };
        return indices.map(i => animateTo(items[i], frames, timing));
      });
    });
    if (!inView || reduced || typeof IntersectionObserver === "undefined") return start();
    let stop: (() => void) | undefined;
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      root.removeAttribute("data-mo-wait");
      stop = start();
    });
    root.setAttribute("data-mo-wait", "");
    observer.observe(root);
    return () => {
      observer.disconnect();
      root.removeAttribute("data-mo-wait");
      stop?.();
    };
  }, [playKey, order, columns, inView, reduced, played, running]);

  return <div {...props} ref={node} />;
}
