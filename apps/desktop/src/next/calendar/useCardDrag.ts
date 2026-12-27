import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { rubberBand, snapDetent, snapPage } from "./gesture";
import type { CardHeights } from "./layout";
import { trackPan } from "./pan";
import { tween } from "./tween";
import type { Detent } from "./types";

interface Options {
  heights: CardHeights;
  /** 卡片宽度，翻一页移动这么远 */
  width: number;
  detent: Detent;
  onDetent: (detent: Detent) => void;
  onPage: (step: -1 | 1) => void;
}

/**
 * 月历卡片的拖动。静止时 dx 为 null、高度就是当前档位的高度；
 * 拖动和回弹期间由这里给出连续变化的高度或横向位移。
 */
export function useCardDrag(options: Options) {
  const latest = useRef(options);
  latest.current = options;
  const [moving, setMoving] = useState<number | null>(null);
  const [dx, setDx] = useState<number | null>(null);
  const movingRef = useRef<number | null>(null);
  const stopTrack = useRef(() => {});
  const stopTween = useRef(() => {});
  /** 翻页动画还没走完就被打断时，先把这一页落定 */
  const finishPage = useRef<(() => void) | null>(null);

  const setHeight = useCallback((value: number | null) => {
    movingRef.current = value;
    setMoving(value);
  }, []);

  const settle = useCallback((target: Detent) => {
    const { heights, detent, onDetent } = latest.current;
    const from = movingRef.current ?? heights[detent];
    stopTween.current();
    setHeight(from);
    // 松手就定下档位，回弹途中点日期按新档位处理
    onDetent(target);
    stopTween.current = tween(from, heights[target], setHeight, () => setHeight(null));
  }, [setHeight]);

  const settlePage = useCallback((from: number, step: -1 | 0 | 1) => {
    const done = () => {
      finishPage.current = null;
      setDx(null);
      if (step) latest.current.onPage(step);
    };
    const stop = tween(from, -step * latest.current.width, setDx, done);
    if (step) finishPage.current = () => { stop(); done(); };
    else finishPage.current = () => { stop(); finishPage.current = null; setDx(null); };
  }, []);

  const onPointerDown = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    stopTrack.current();
    let base = 0;
    let axis: "x" | "y" = "y";
    stopTrack.current = trackPan(event, {
      onLock(locked) {
        axis = locked;
        finishPage.current?.();
        stopTween.current();
        const { heights, detent } = latest.current;
        base = movingRef.current ?? heights[detent];
        // 高度还没停稳就横着滑：先让高度落到当前档位
        if (axis === "x") setHeight(null);
        return true;
      },
      onMove(x, y) {
        const { heights } = latest.current;
        if (axis === "x") setDx(x);
        else setHeight(rubberBand(base + y, heights[0], heights[2]));
      },
      onEnd(x, y, velocity) {
        const { heights, width } = latest.current;
        if (axis === "x") settlePage(x, snapPage(x, velocity.x, width));
        else settle(snapDetent(base + y, velocity.y, heights));
      },
      onCancel() {
        if (axis === "x") settlePage(0, 0);
        else settle(latest.current.detent);
      },
    });
  }, [setHeight, settle, settlePage]);

  // 换到行数不同的月份，或屏幕尺寸变了：从旧高度过渡过去
  const rest = options.heights[options.detent];
  const previous = useRef({ rest, detent: options.detent });
  useLayoutEffect(() => {
    const { rest: from, detent } = previous.current;
    previous.current = { rest, detent: options.detent };
    if (from === rest || detent !== options.detent || movingRef.current !== null) return;
    setHeight(from);
    stopTween.current = tween(from, rest, setHeight, () => setHeight(null));
  }, [rest, options.detent, setHeight]);

  useLayoutEffect(() => () => {
    stopTrack.current();
    stopTween.current();
    finishPage.current = null;
  }, []);

  return { height: moving ?? rest, dragging: moving !== null, dx, onPointerDown, moveTo: settle };
}
