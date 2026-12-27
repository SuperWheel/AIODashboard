import { useLayoutEffect, useRef, useState, type Key, type RefObject } from "react";
import { type MotionHandle } from "./animate";
import { useReducedMotion } from "./MotionRoot";

/** 每次重播等首次进入视口，例如 useInViewOnce(ref, true, month)。 */
export function useInViewOnce(ref: RefObject<Element>, enabled = true, playKey?: Key) {
  const [intersecting, setIntersecting] = useState(false);
  const seen = useRef<{ key?: Key }>();
  const observe = enabled && typeof IntersectionObserver !== "undefined";
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || !observe) return;
    // 被裁切的图元初始可能没有面积，观察它所在的画布。
    const target = node instanceof SVGElement ? node.ownerSVGElement ?? node : node;
    const observer = new IntersectionObserver(([entry]) => setIntersecting(entry.isIntersecting));
    observer.observe(target);
    return () => observer.disconnect();
  }, [observe, ref]);
  // 已在视口时切换数据直接续播，避免先隐藏一帧。
  useLayoutEffect(() => {
    if (intersecting) seen.current = { key: playKey };
    else if (seen.current?.key !== playKey) seen.current = undefined;
  }, [intersecting, playKey]);
  return !observe || intersecting || (!!seen.current && seen.current.key === playKey);
}

export type RevealOptions = { playKey?: Key; inView?: boolean };

// 仅在重播或内容首次到达时启动。打断时让 animateTo 先取当前帧。
export function useReveal(
  ref: RefObject<SVGElement>, { playKey, inView }: RevealOptions,
  present: boolean, start: () => MotionHandle,
) {
  const reduced = useReducedMotion();
  const visible = useInViewOnce(ref, !!inView && !reduced, playKey);
  const [done, setDone] = useState<{ key?: Key }>();
  const finished = !!done && done.key === playKey;
  const motion = useRef<MotionHandle>();
  useLayoutEffect(() => {
    if (!present || !visible || reduced || finished) {
      motion.current?.cancel();
      motion.current = undefined;
      if (!present && finished) setDone(undefined);
      else if (present && reduced && !finished) setDone({ key: playKey });
      return;
    }
    setDone(undefined);
    const handle = start();
    motion.current = handle;
    void handle.finished.then(ok => {
      if (ok && motion.current === handle) setDone({ key: playKey });
    });
  }, [present, visible, reduced, finished, playKey]);
  useLayoutEffect(() => () => motion.current?.cancel(), []);
  return { hidden: !finished && !visible, revealing: present && !reduced && !finished };
}
