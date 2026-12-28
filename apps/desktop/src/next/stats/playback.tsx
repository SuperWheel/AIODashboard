import {
  createContext, useContext, useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef,
} from "react";
import { animateTo, CountUp, DURATION, EASE, useInViewOnce, useReducedMotion } from "../motion";
import { enterDelay } from "../motion/pages";
import type { StatsPeriod, StatsSource } from "./types";

export function createEntrance() {
  let owner: object | undefined;
  return (visit: object, ready: boolean, reduced: boolean) => {
    if (!ready) return false;
    // 严格模式会用同一个实例重装副作用，真正离开后不再分配播放权。
    owner ??= visit;
    return owner === visit && !reduced;
  };
}

// 此时整页横移已接近结束，卡片不必等到最后一帧。
const CARD_START_MS = 150;
const CONTENT_DELAY_MS = 60;

const claim = createEntrance();
export const Entrance = createContext<number | null>(null);
export const Playback = createContext<"static" | "waiting" | "play">("static");
export const usePlayback = () => useContext(Playback);

export function useEntrance(ready: boolean, source: StatsSource, period: StatsPeriod, refresh: number) {
  const reduced = useReducedMotion();
  const visit = useRef({});
  const [deadline] = useState(() => performance.now() + CARD_START_MS);
  const initial = useRef({ source, period, refresh });
  const [start, setStart] = useState<number | null>(null);
  const [stopped, stop] = useState(false);
  const changed = initial.current.source !== source || initial.current.period !== period ||
    initial.current.refresh !== refresh;
  useLayoutEffect(() => {
    const granted = claim(visit.current, ready, reduced);
    if (changed || (ready && !granted)) stop(true);
    else if (granted && !stopped && start === null) setStart(Math.max(deadline, performance.now()));
  }, [changed, deadline, ready, reduced, start, stopped]);
  return {
    start: changed || stopped || reduced ? null : start,
    finish: () => stop(true),
  };
}

export function cardTiming(start: number, now: number, index: number, count: number) {
  const delay = Math.max(0, start + enterDelay(index, count) - now);
  return { delay, playAfter: delay + CONTENT_DELAY_MS };
}

export function CardFrame(props: ComponentPropsWithoutRef<"section">) {
  const start = useContext(Entrance);
  const root = useRef<HTMLElement>(null);
  const visible = useInViewOnce(root, start !== null);
  const [playing, setPlaying] = useState(false);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || start === null || !visible) return;
    const items = Array.from(el.parentElement!.children);
    const { delay, playAfter } = cardTiming(start, performance.now(), items.indexOf(el), items.length);
    const motion = animateTo(el, [{ opacity: 0, translate: "0 8px" }, {}], {
      duration: DURATION.base, delay, easing: EASE.out,
    });
    // 内容启动时上浮还在进行，不能因播放状态改变而清理卡片动画。
    const timer = window.setTimeout(() => setPlaying(true), playAfter);
    return () => {
      window.clearTimeout(timer);
      motion.cancel();
    };
  }, [start, visible]);
  return (
    <Playback.Provider value={start === null ? "static" : playing ? "play" : "waiting"}>
      <section {...props} ref={root} data-mo-wait={start !== null && !visible ? "" : undefined} />
    </Playback.Provider>
  );
}

const decimal = (n: number) => n.toFixed(1);

export function StatNumber({ value, tenths }: { value: number; tenths?: boolean }) {
  const status = usePlayback();
  if (status === "play") return <CountUp value={value} format={tenths ? decimal : undefined} />;
  const final = tenths ? decimal(value) : value;
  if (status === "static") return <span className="stats-number">{final}</span>;
  // 与 CountUp 共用最终值占位，起滚时数字和单位都不移位。
  return (
    <span className="mo-count">
      <span className="mo-count-final">{final}</span>
      <span aria-hidden="true" className="mo-count-digits">{tenths ? decimal(0) : 0}</span>
    </span>
  );
}
