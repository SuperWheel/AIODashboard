import {
  Children, isValidElement, useLayoutEffect, useRef, useState,
  type ComponentPropsWithoutRef, type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { animateTo, type MotionHandle } from "./animate";
import { flipOffsets, retainExits, type FlipEntry } from "./flip";
import { useReducedMotion } from "./MotionRoot";
import { EASE, SPRING } from "./tokens";
import { createSpringAnimation } from "./useSpring";
import "./list.css";

const RESIZE_MS = 240;
const MOVE_DELAY = 180;
type Entry = FlipEntry<ReactNode>;
type Item = { el: HTMLDivElement; shift(delta: number, delay: number, primary: boolean): void };

export type FlipListProps = ComponentPropsWithoutRef<"div"> & {
  gap?: number | string;
  moveDelay?: number;
};

/** 传入有稳定 key 的列项目。例：<FlipList gap={8}>{rows}</FlipList> */
export function FlipList({ gap, moveDelay = MOVE_DELAY, children, style, ...props }: FlipListProps) {
  const reduced = useReducedMotion();
  const root = useRef<HTMLDivElement>(null);
  const items = useRef(new Map<string, Item>());
  const next = Children.toArray(children).map((child, i) => ({
    key: String(isValidElement(child) ? child.key : i), child,
  }));
  const [saved, setSaved] = useState<{ children: ReactNode; rows: Entry[] }>({ children, rows: next });
  let rows = saved.rows;
  if (saved.children !== children || (reduced && rows.some(row => row.leaving))) {
    rows = reduced ? next : retainExits(rows, next);
    setSaved({ children, rows });
  }
  const previous = useRef(rows);
  const oldKeys = new Set(previous.current.map(row => row.key));
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = rows;
    if (reduced || rows === before || !root.current) return;
    const common = rows.filter(row => oldKeys.has(row.key)).map(row => row.key);
    const current = new Set(common);
    const old = before.filter(row => current.has(row.key)).map(row => row.key);
    if (old.every((key, i) => common[i] === key)) return;
    const spacing = parseFloat(getComputedStyle(root.current).rowGap) || 0;
    const sizes = new Map<string, number>();
    for (const key of common) {
      const el = items.current.get(key)?.el;
      if (el) sizes.set(key, el.getBoundingClientRect().height + spacing + parseFloat(getComputedStyle(el).marginBottom));
    }
    const shifts = flipOffsets(old, common, sizes);
    const largest = Math.max(...Array.from(shifts.values(), Math.abs));
    for (const [key, delta] of shifts) {
      if (delta) items.current.get(key)?.shift(delta, moveDelay, Math.abs(delta) === largest);
    }
  });

  const remove = (key: string) => setSaved(state => ({
    ...state, rows: state.rows.filter(row => row.key !== key || !row.leaving),
  }));
  return (
    <div {...props} ref={root} style={{ display: "flex", flexDirection: "column", gap, ...style }}>
      {rows.map((row, index) => (
        <FlipItem key={row.key} row={row} items={items.current} entering={!oldKeys.has(row.key)}
          withGap={index > 0 || (row.leaving ? next.length > 0 : oldKeys.size > 0)}
          remove={remove} />
      ))}
    </div>
  );
}

function FlipItem({ row, entering, items, withGap, remove }: {
  row: Entry; entering: boolean; items: Map<string, Item>; withGap: boolean; remove(key: string): void;
}) {
  const { child, key, leaving = false } = row;
  const ref = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const resize = useRef<MotionHandle>();
  const delayId = useRef<number>();
  const [y] = useState(() => createSpringAnimation(0));
  useLayoutEffect(() => {
    const el = ref.current!;
    items.set(key, {
      el,
      shift(delta, delay, primary) {
        window.clearTimeout(delayId.current);
        const { value, velocity } = y.stop();
        const from = value + delta;
        y.set(from, velocity);
        el.style.zIndex = primary ? "2" : "1";
        const play = () => {
          el.style.transform = "";
          y.to(0, SPRING.snappy, reduced, [
            [el, t => ({ transform: `translateY(${t}px)` })],
          ], () => { el.style.zIndex = ""; });
        };
        if (value || velocity || delay <= 0) play();
        else {
          el.style.transform = `translateY(${from}px)`;
          delayId.current = window.setTimeout(play, delay);
        }
      },
    });
    return () => {
      items.delete(key);
      y.stop();
      window.clearTimeout(delayId.current);
      resize.current?.cancel();
    };
  }, [items, key, y, reduced]);

  const wasHidden = useRef(entering);
  useLayoutEffect(() => {
    const changed = wasHidden.current !== leaving;
    wasHidden.current = leaving;
    const el = ref.current!;
    if (reduced) {
      window.clearTimeout(delayId.current);
      y.set(0);
      el.style.transform = "";
      el.style.zIndex = "";
      resize.current?.cancel();
      el.style.overflow = "";
      return;
    }
    if (!changed && !resize.current) return;
    const gap = withGap ? parseFloat(getComputedStyle(el.parentElement!).rowGap) || 0 : 0;
    const height = el.firstElementChild!.getBoundingClientRect().height;
    const hidden = { height: "0px", opacity: 0, marginBottom: -gap + "px" };
    const full = { height: height + "px", opacity: 1, marginBottom: "0px" };
    el.style.overflow = "hidden";
    const motion = animateTo(el, leaving ? [full, hidden] : [hidden, full],
      { duration: RESIZE_MS, easing: EASE.out });
    resize.current = motion;
    void motion.finished.then(ok => {
      if (!ok || resize.current !== motion) return;
      resize.current = undefined;
      el.style.overflow = "";
      if (leaving) flushSync(() => remove(key));
    });
  }, [leaving, reduced, y]);

  return (
    <div ref={ref} className="mo-flip-item" {...(leaving ? { inert: "", "aria-hidden": true } : {})}>
      <div className="mo-flip-body">{child}</div>
    </div>
  );
}
