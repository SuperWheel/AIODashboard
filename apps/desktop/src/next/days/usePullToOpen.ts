import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { movedTooFar, opensAll, trackPull, type PullAnchor } from "./gesture";

/**
 * 横排的「继续拉」。手指滚动交给浏览器，这里只看到头之后还拉了多远；
 * 鼠标没有原生拖动，由这里代为滚动。返回到头之后的位移，松手时过了阈值就 onOpen。
 */
export function usePullToOpen(scroller: RefObject<HTMLElement | null>, onOpen: () => void): number {
  const [pull, setPull] = useState(0);
  const open = useRef(onOpen);
  useLayoutEffect(() => {
    open.current = onOpen;
  }, [onOpen]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const life = new AbortController();
    const passive = { passive: true, signal: life.signal };
    let anchor: PullAnchor = null;
    let current = 0;

    const track = (x: number, y: number, scrollLeft = el.scrollLeft) => {
      ({ anchor, pull: current } = trackPull(anchor, {
        x, y, scrollLeft, maxScroll: el.scrollWidth - el.clientWidth,
      }));
      setPull(current);
    };
    const finish = (commit: boolean) => {
      const ready = commit && opensAll(current);
      anchor = null;
      current = 0;
      setPull(0);
      if (ready) open.current();
    };

    // 触屏：原生滚动期间指针事件会被取消，只有 touch 事件一直有
    const touch = (e: TouchEvent) => {
      if (e.touches.length !== 1) return finish(false);
      track(e.touches[0].clientX, e.touches[0].clientY);
    };
    el.addEventListener("touchstart", touch, passive);
    el.addEventListener("touchmove", touch, passive);
    el.addEventListener("touchend", () => finish(true), passive);
    el.addEventListener("touchcancel", () => finish(false), passive);

    el.addEventListener("pointerdown", (e) => {
      if (e.pointerType !== "mouse" || e.button !== 0) return;
      const drag = new AbortController();
      const options = { signal: drag.signal };
      const startX = e.clientX;
      const startY = e.clientY;
      const startScroll = el.scrollLeft;
      let dragged = false;
      const stop = (commit: boolean) => {
        drag.abort();
        finish(commit);
      };
      window.addEventListener("pointermove", (m) => {
        dragged ||= movedTooFar(m.clientX - startX, m.clientY - startY);
        if (!dragged) return;
        el.scrollLeft = startScroll - (m.clientX - startX);
        track(m.clientX, m.clientY);
      }, options);
      window.addEventListener("pointerup", () => {
        stop(true);
        if (!dragged) return;
        // 拖动后浏览器补发的 click 不能当成点卡片
        const guard = new AbortController();
        window.addEventListener("click", (c) => {
          c.preventDefault();
          c.stopPropagation();
        }, { capture: true, signal: guard.signal });
        window.setTimeout(() => guard.abort());
      }, options);
      window.addEventListener("pointercancel", () => stop(false), options);
      window.addEventListener("blur", () => stop(false), options);
      life.signal.addEventListener("abort", () => drag.abort(), options);
    }, { signal: life.signal });

    return () => life.abort();
  }, [scroller]);

  return pull;
}
