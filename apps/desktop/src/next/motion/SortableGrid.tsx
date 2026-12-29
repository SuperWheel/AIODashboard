import {
  useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type ReactNode,
} from "react";
import { useReducedMotion } from "./MotionRoot";
import { edgeScroll, hoverIndex, moveItem, slotRect, type GridSize, type Point } from "./sortable";
import { DRAG_SLOP, LONG_PRESS_MS } from "./tokens";
import { useSpringValue } from "./useSpring";
import "./calendar.css";

const LIFT_SCALE = 0.05;
const LIFT_ANGLE = 2;
const SHADOW = "0 18px 42px rgb(24 39 75 / 0.19)";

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

type Pointer = { offset: Point; move?: (point: Point) => void };
type Drag = { from: number; to: number; pointer: Pointer; size: GridSize };

function scrollParent(el: HTMLElement) {
  for (let node = el.parentElement; node; node = node.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(node).overflowY)) return node;
  }
  return document.scrollingElement ?? document.documentElement;
}

function Tile({ index, target, pointer, size, children, disabled }: {
  index: number; target: number; pointer?: Pointer; size?: GridSize; children: ReactNode; disabled: boolean;
}) {
  const node = useRef<HTMLDivElement>(null);
  const previous = useRef(index);
  const shadow = useRef<HTMLDivElement>(null);
  const position = useRef({ x: 0, y: 0 });
  const reduced = useReducedMotion();
  const lifted = !!pointer;

  function translate() {
    const { x, y } = position.current;
    if (node.current) node.current.style.translate = x || y ? `${x}px ${y}px` : "";
  }
  const sx = useSpringValue(0, x => { position.current.x = x; translate(); });
  const sy = useSpringValue(0, y => { position.current.y = y; translate(); });
  const lift = useSpringValue(0, amount => {
    const el = node.current;
    const shade = shadow.current;
    if (!el || !shade) return;
    el.style.scale = !reduced && amount ? String(1 + amount * LIFT_SCALE) : "";
    el.style.rotate = !reduced && amount ? `${amount * LIFT_ANGLE}deg` : "";
    el.style.zIndex = lifted || amount > 0 ? "1" : "";
    if (shade.hidden !== (amount <= 0)) shade.hidden = amount <= 0;
    shade.style.opacity = amount > 0 && amount < 1 ? String(amount) : "";
  });

  useLayoutEffect(() => {
    if (lifted) node.current!.style.zIndex = "1";
    lift.to(lifted ? 1 : 0);
  }, [lifted, lift, reduced]);

  useLayoutEffect(() => {
    if (pointer) {
      pointer.move = ({ x, y }) => {
        sx.set(x);
        sy.set(y);
      };
      pointer.move(pointer.offset);
      return () => { pointer.move = undefined; };
    }
    if (!size && previous.current === index) {
      sx.to(0);
      sy.to(0);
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
  }, [index, target, pointer, size, sx, sy]);

  return (
    <div ref={node} data-mo-slot={index} tabIndex={disabled ? undefined : 0}
      className="mo-sort-tile" aria-keyshortcuts={disabled ? undefined : "Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown"}
    >
      <div ref={shadow} hidden aria-hidden="true" style={{
        position: "absolute", inset: 0, borderRadius: "inherit", pointerEvents: "none", boxShadow: SHADOW,
      }} />
      {children}
    </div>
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
      const origin = { x: scroller.scrollLeft, y: scroller.scrollTop };
      const pointer: Pointer = { offset: { x: 0, y: 0 } };
      let published = false;
      const size = { columns, gap, width: tile.offsetWidth, height: tile.offsetHeight };
      const slots = latest.current.ids.map((_, i) => slotRect(i, size));
      const base = slots[from];
      let to = from;
      let x = clientX;
      let y = clientY;
      let frame = 0;
      let last = 0;
      let top = 0;
      let bottom = 0;

      function measureEdges() {
        const rect = scroller === document.scrollingElement ? null : scroller.getBoundingClientRect();
        top = Math.max(0, rect?.top ?? 0);
        const edge = el.closest("[data-next-shell]")?.getBoundingClientRect().bottom ?? innerHeight;
        // 键盘弹着时滚动区仍铺到屏幕底边，被盖住的一段写在 scroll-padding 里
        const covered = parseFloat(getComputedStyle(scroller).scrollPaddingBottom) || 0;
        bottom = Math.min(edge, (rect?.bottom ?? edge) - covered);
      }

      function update() {
        const offset = { x: x - clientX + scroller.scrollLeft - origin.x, y: y - clientY + scroller.scrollTop - origin.y };
        pointer.offset = offset;
        pointer.move?.(offset);
        const next = hoverIndex({
          x: base.x + offset.x + size.width / 2, y: base.y + offset.y + size.height / 2,
        }, slots, to);
        if (published && to === next) return;
        published = true;
        if (to !== next) latest.current.onHover?.(next);
        to = next;
        setDrag({ from, to, size, pointer });
      }

      function autoScroll(now: number) {
        const speed = edgeScroll(y, top, bottom);
        if (speed) {
          const before = scroller.scrollTop;
          scroller.scrollTop += speed * Math.max(0, Math.min(32, now - last)) / 1000;
          if (before !== scroller.scrollTop) update();
        }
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
        last = performance.now();
        measureEdges();
        window.addEventListener("resize", measureEdges, options);
        window.addEventListener("aiokeyboard", measureEdges, options);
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
            pointer={lifted ? drag.pointer : undefined} disabled={disabled}>
            {renderItem(id, { lifted, index: target })}
          </Tile>
        );
      })}
      {drag && <div className="mo-sort-slot" aria-hidden="true"
        style={{ gridColumn: (drag.to % columns + 1) + " / span 1", gridRow: (Math.floor(drag.to / columns) + 1) + " / span 1" }} />}
    </div>
  );
}
