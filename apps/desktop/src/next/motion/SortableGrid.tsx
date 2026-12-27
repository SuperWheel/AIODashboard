import {
  useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type ReactNode,
} from "react";
import { useReducedMotion } from "./MotionRoot";
import { edgeScroll, hoverIndex, moveItem, slotRect, type GridSize, type Point } from "./sortable";
import { DRAG_SLOP, LONG_PRESS_MS } from "./tokens";
import { useSpringValue } from "./useSpring";
import "./calendar.css";

export type SortableGridProps<T extends string | number = string> =
  Omit<ComponentPropsWithoutRef<"div">, "children"> & {
    ids: readonly T[];
    columns?: number;
    gap?: number;
    disabled?: boolean;
    onReorder(ids: T[]): void;
    onLift?(id: T | null): void;
    onHover?(index: number): void;
    renderItem(id: T, state: { lifted: boolean; index: number }): ReactNode;
  };

type Drag = { from: number; to: number; offset: Point; size: GridSize };

function scrollParent(el: HTMLElement) {
  for (let node = el.parentElement; node; node = node.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(node).overflowY)) return node;
  }
  return document.scrollingElement ?? document.documentElement;
}

function Tile({ index, target, offset, size, children, disabled }: {
  index: number; target: number; offset?: Point; size?: GridSize; children: ReactNode; disabled: boolean;
}) {
  const node = useRef<HTMLDivElement>(null);
  const previous = useRef(index);
  const [x, setX] = useState(0);
  const [y, setY] = useState(0);
  const [amount, setAmount] = useState(0);
  const sx = useSpringValue(0, setX);
  const sy = useSpringValue(0, setY);
  const lift = useSpringValue(0, setAmount);
  const reduced = useReducedMotion();
  const lifted = !!offset;

  useLayoutEffect(() => {
    lift.to(lifted ? 1 : 0);
  }, [lifted, lift]);

  useLayoutEffect(() => {
    if (offset) {
      sx.set(offset.x);
      sy.set(offset.y);
      return;
    }
    const grid = size ?? {
      columns: Number(node.current!.parentElement!.dataset.columns),
      gap: parseFloat(getComputedStyle(node.current!.parentElement!).columnGap),
      width: node.current!.offsetWidth, height: node.current!.offsetHeight,
    };
    const old = slotRect(previous.current, grid);
    const base = slotRect(index, grid);
    const dest = slotRect(target, grid);
    previous.current = index;
    // 父组件确认顺序时布局已变，把现有位移和速度换算到新槽位；拒绝时原路回去。
    function move(spring: typeof sx, delta: number, goal: number) {
      const velocity = spring.velocity();
      if (delta) spring.set(spring.get() + delta);
      spring.to(goal, { velocity });
    }
    move(sx, old.x - base.x, dest.x - base.x);
    move(sy, old.y - base.y, dest.y - base.y);
  }, [index, target, offset, size, sx, sy]);

  const raised = lifted || amount > 0;
  return (
    <div ref={node} data-mo-slot={index} tabIndex={disabled ? undefined : 0}
      className="mo-sort-tile" aria-keyshortcuts={disabled ? undefined : "Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown"}
      style={{
        translate: x || y ? `${x}px ${y}px` : undefined,
        scale: !reduced && amount ? 1 + amount * 0.05 : undefined,
        rotate: !reduced && amount ? `${amount * 2}deg` : undefined,
        boxShadow: raised ? `0 18px 42px rgb(24 39 75 / ${amount * 0.19})` : undefined,
        zIndex: raised ? 1 : undefined,
      }}>{children}</div>
  );
}

/** 长按拖动排序，聚焦后也可以按 Alt 加方向键。
 * <SortableGrid ids={ids} onReorder={setIds} renderItem={id => <button>{id}</button>} />
 */
export function SortableGrid<T extends string | number>({
  ids, columns = 2, gap = 10, disabled = false, onReorder, onLift, onHover, renderItem,
  style, className = "", onKeyDownCapture, onContextMenuCapture, onDragStartCapture, ...props
}: SortableGridProps<T>) {
  const grid = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag>();
  const latest = useRef({ ids, onReorder, onLift, onHover });
  const cancel = useRef<() => void>();
  const suppress = useRef(false);
  useLayoutEffect(() => {
    const old = latest.current.ids;
    latest.current = { ids, onReorder, onLift, onHover };
    if (ids.length !== old.length || ids.some((id, i) => id !== old[i])) cancel.current?.();
  });

  useLayoutEffect(() => {
    if (disabled) return;
    const el = grid.current!;
    const binding = new AbortController();
    const capture = { capture: true, signal: binding.signal };
    let lifted = false;

    function down(start: PointerEvent) {
      if (!start.isPrimary || start.button !== 0 || cancel.current || !(start.target instanceof Element)) return;
      const tile = start.target.closest<HTMLElement>("[data-mo-slot]");
      if (!tile || tile.parentElement !== el || start.target.closest("input,textarea,select,[data-no-drag]")) return;
      const from = Number(tile.dataset.moSlot);
      const { pointerId, clientX, clientY } = start;
      const active = new AbortController();
      const options = { capture: true, signal: active.signal };
      const scroller = scrollParent(el);
      const origin = el.getBoundingClientRect();
      const size = { columns, gap, width: tile.offsetWidth, height: tile.offsetHeight };
      const slots = latest.current.ids.map((_, i) => slotRect(i, size));
      const base = slots[from];
      let to = from;
      let x = clientX;
      let y = clientY;
      let frame = 0;
      let last = performance.now();

      function update() {
        const bounds = el.getBoundingClientRect();
        const offset = { x: x - clientX + origin.x - bounds.x, y: y - clientY + origin.y - bounds.y };
        const next = hoverIndex({
          x: base.x + offset.x + size.width / 2, y: base.y + offset.y + size.height / 2,
        }, slots, to);
        if (to !== next) latest.current.onHover?.(next);
        to = next;
        setDrag({ from, to, size, offset });
      }

      function autoScroll(now: number) {
        const rect = scroller.getBoundingClientRect();
        const speed = scroller === document.scrollingElement ? edgeScroll(y, 0, innerHeight)
          : edgeScroll(y, Math.max(0, rect.top), Math.min(innerHeight, rect.bottom));
        const before = scroller.scrollTop;
        if (speed) scroller.scrollTop += speed * Math.min(32, now - last) / 1000;
        if (before !== scroller.scrollTop) update();
        last = now;
        frame = requestAnimationFrame(autoScroll);
      }

      function end(commit: boolean, unmount = false) {
        if (active.signal.aborted) return;
        active.abort();
        clearTimeout(timer);
        cancelAnimationFrame(frame);
        cancel.current = undefined;
        if (!lifted) return;
        lifted = false;
        if (el.hasPointerCapture(pointerId)) el.releasePointerCapture(pointerId);
        if (unmount) return;
        setDrag(undefined);
        const callbacks = latest.current;
        callbacks.onLift?.(null);
        if (commit && to !== from) callbacks.onReorder(moveItem(callbacks.ids, from, to));
      }

      const timer = window.setTimeout(() => {
        try { el.setPointerCapture(pointerId); } catch { return end(false); }
        lifted = suppress.current = true;
        navigator.vibrate?.(10);
        latest.current.onLift?.(latest.current.ids[from]);
        latest.current.onHover?.(from);
        update();
        frame = requestAnimationFrame(autoScroll);
      }, LONG_PRESS_MS);
      cancel.current = () => end(false);
      binding.signal.addEventListener("abort", () => end(false, !grid.current), { signal: active.signal });
      window.addEventListener("pointermove", event => {
        if (event.pointerId !== pointerId) return;
        x = event.clientX;
        y = event.clientY;
        if (lifted) update();
        else if (Math.hypot(x - clientX, y - clientY) > DRAG_SLOP) {
          suppress.current = true;
          end(false);
        }
      }, options);
      window.addEventListener("pointerup", event => {
        if (event.pointerId === pointerId) end(true);
      }, options);
      window.addEventListener("pointercancel", event => {
        if (event.pointerId === pointerId) end(false);
      }, options);
      el.addEventListener("lostpointercapture", event => {
        if (event.target === el && event.pointerId === pointerId) end(false);
      }, options);
      window.addEventListener("keydown", event => {
        if (event.key === "Escape") end(false);
      }, options);
      window.addEventListener("blur", e => { if (e.target === window) end(false); }, options);
    }

    window.addEventListener("pointerdown", () => { suppress.current = false; }, capture);
    window.addEventListener("click", event => {
      if (!suppress.current || !event.detail) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      suppress.current = false;
    }, capture);
    el.addEventListener("pointerdown", down, capture);
    el.addEventListener("touchmove", event => {
      if (lifted && event.cancelable) event.preventDefault();
    }, { ...capture, passive: false });
    return () => binding.abort();
  }, [columns, gap, disabled]);

  const order = drag ? moveItem(ids, drag.from, drag.to) : ids;
  return (
    <div {...props} ref={grid} className={"mo-sort " + className} data-columns={columns}
      style={{ ...style, gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gap }}
      onDragStartCapture={e => { if (!disabled) e.preventDefault(); onDragStartCapture?.(e); }}
      onContextMenuCapture={e => { if (!disabled) e.preventDefault(); onContextMenuCapture?.(e); }}
      onKeyDownCapture={e => {
        onKeyDownCapture?.(e);
        if (e.defaultPrevented || disabled || drag || !e.altKey || !(e.target instanceof Element)) return;
        const tile = e.target.closest<HTMLElement>("[data-mo-slot]");
        if (!tile || tile.parentElement !== e.currentTarget) return;
        const from = Number(tile.dataset.moSlot);
        const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[e.key];
        if (!step) return;
        e.preventDefault();
        const to = from + step;
        if (to >= 0 && to < ids.length) onReorder(moveItem(ids, from, to));
      }}>
      {ids.map((id, index) => {
        const target = drag ? order.indexOf(id) : index;
        const lifted = drag?.from === index;
        return (
          <Tile key={id} index={index} target={target} size={drag?.size}
            offset={lifted ? drag.offset : undefined} disabled={disabled}>
            {renderItem(id, { lifted, index: target })}
          </Tile>
        );
      })}
      {drag && <div className="mo-sort-slot" aria-hidden="true"
        style={{ gridColumn: (drag.to % columns + 1) + " / span 1", gridRow: (Math.floor(drag.to / columns) + 1) + " / span 1" }} />}
    </div>
  );
}
