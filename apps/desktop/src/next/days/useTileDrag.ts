import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { edgeScroll, LIFT_MS, movedTooFar, slotAt, slotOrigin, type GridShape } from "./gesture";

export interface TileDrag {
  id: string;
  /** 松手会放到第几格（从 0 起） */
  target: number;
  /** 卡片左上角，相对网格 */
  x: number;
  y: number;
  width: number;
}

const CLICK_AFTER_RELEASE_MS = 400;

/**
 * 长按卡片拎起来拖动。卡片要带 data-day-id，且 DOM 顺序在拖动期间不能变
 * （触屏手势绑在按下的那个元素上，元素被挪走手势就断了），换位用 CSS order 表现。
 */
export function useTileDrag({ grid, scroller, ids, columns, rowHeight, gap, enabled, onDrop }: {
  grid: RefObject<HTMLElement | null>;
  scroller: RefObject<HTMLElement | null>;
  ids: string[];
  columns: number;
  rowHeight: number;
  gap: number;
  enabled: boolean;
  onDrop(id: string, target: number): void;
}): TileDrag | null {
  const [drag, setDrag] = useState<TileDrag | null>(null);
  const latest = useRef({ ids, onDrop });
  useLayoutEffect(() => {
    latest.current = { ids, onDrop };
  });

  // 列表在拖动途中变了（例如后台刷新），原来的格子不再对得上，放弃这次拖动
  const key = ids.join("\n");

  useLayoutEffect(() => {
    const el = grid.current;
    if (!el || !enabled) return;
    const life = new AbortController();
    let lifted = false;

    // 拎起来之后手指移动不能再滚动页面。必须在按下之前就挂好，且不能是 passive
    el.addEventListener("touchmove", (e) => {
      if (lifted && e.cancelable) e.preventDefault();
    }, { passive: false, signal: life.signal });
    // 触屏长按会合成系统菜单，拎起时不要它
    el.addEventListener("contextmenu", (e) => e.preventDefault(), { signal: life.signal });

    el.addEventListener("pointerdown", (down) => {
      const tile = down.target instanceof Element ? down.target.closest<HTMLElement>("[data-day-id]") : null;
      const id = tile?.dataset.dayId;
      if (!tile || !id || !down.isPrimary || down.button !== 0 || lifted) return;

      const press = new AbortController();
      const options = { signal: press.signal, capture: true };
      life.signal.addEventListener("abort", () => press.abort(), { signal: press.signal });
      let point = { x: down.clientX, y: down.clientY };
      const box = tile.getBoundingClientRect();
      const grab = { x: down.clientX - box.left, y: down.clientY - box.top };
      let current: TileDrag | null = null;
      let frame = 0;

      const place = () => {
        const area = el.getBoundingClientRect();
        const shape: GridShape = { width: area.width, columns, rowHeight, gap, count: latest.current.ids.length };
        const { width } = slotOrigin(0, shape);
        const x = point.x - grab.x - area.left;
        const y = point.y - grab.y - area.top;
        const target = slotAt({ x: x + width / 2, y: y + rowHeight / 2 }, shape);
        current = { id, target, x, y, width };
        setDrag(current);
      };
      const autoScroll = () => {
        const view = scroller.current;
        if (view) {
          const area = view.getBoundingClientRect();
          const step = edgeScroll(point.y, area.top, area.bottom);
          const before = view.scrollTop;
          if (step) view.scrollTop += step;
          if (view.scrollTop !== before) place();
        }
        frame = requestAnimationFrame(autoScroll);
      };

      const timer = window.setTimeout(() => {
        lifted = true;
        navigator.vibrate?.(10);
        place();
        frame = requestAnimationFrame(autoScroll);
      }, LIFT_MS);

      press.signal.addEventListener("abort", () => {
        window.clearTimeout(timer);
        cancelAnimationFrame(frame);
        lifted = false;
        setDrag(null);
      });

      window.addEventListener("pointermove", (e) => {
        if (e.pointerId !== down.pointerId) return;
        point = { x: e.clientX, y: e.clientY };
        if (lifted) place();
        else if (movedTooFar(e.clientX - down.clientX, e.clientY - down.clientY)) press.abort();
      }, options);
      window.addEventListener("pointerup", (e) => {
        if (e.pointerId !== down.pointerId) return;
        const done = current;
        press.abort();
        if (!done) return;
        // 松手后补发的 click 不能当成打开详情
        const guard = new AbortController();
        window.addEventListener("click", (c) => {
          guard.abort();
          c.preventDefault();
          c.stopPropagation();
        }, { capture: true, signal: guard.signal });
        window.setTimeout(() => guard.abort(), CLICK_AFTER_RELEASE_MS);
        latest.current.onDrop(done.id, done.target);
      }, options);
      window.addEventListener("pointercancel", (e) => {
        if (e.pointerId === down.pointerId) press.abort();
      }, options);
      window.addEventListener("scroll", () => {
        if (!lifted) press.abort();
      }, options);
      window.addEventListener("blur", () => press.abort(), { signal: press.signal });
      window.addEventListener("keydown", (e) => {
        if (e.key === "Escape") press.abort();
      }, options);
    }, { signal: life.signal });

    return () => life.abort();
  }, [grid, scroller, columns, rowHeight, gap, enabled, key]);

  return drag;
}
