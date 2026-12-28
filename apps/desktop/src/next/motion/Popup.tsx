import {
  useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type CSSProperties,
  type ReactNode, type RefObject, type SyntheticEvent,
} from "react";
import { createPortal, flushSync } from "react-dom";
import { animateTo, type MotionHandle } from "./animate";
import { useOverlayHost, useReducedMotion } from "./MotionRoot";
import { cellScale, originFor, placeNear, type Placement, type Rect } from "./overlay";
import { clamp, lerp, progress } from "./physics";
import { DURATION, EASE, SPRING } from "./tokens";
import { usePresence } from "./usePresence";
import { createSpringAnimation } from "./useSpring";
import "./overlays.css";

const STACK_LEVEL = 40;
const EDGE = 8;
const HALO_START = 0.3;
const LINER_ANGLE = "-3.4deg";
const layers: HTMLElement[] = [];
const focusable = 'button, input, textarea, select, a[href], [tabindex], [contenteditable="true"]';

function stop(event: SyntheticEvent) {
  event.stopPropagation();
}

function tabStops(panel: HTMLElement) {
  return Array.from(panel.querySelectorAll<HTMLElement>(focusable)).filter(node =>
    node.tabIndex >= 0 && !node.closest('[inert], :disabled, [hidden]') &&
    node.getClientRects().length && getComputedStyle(node).visibility === "visible");
}

// 同一时刻只由最上层接管按键。提示层不抢焦点，也不挡住图表手势。
export function useOverlay({
  open, panel, close, modal = true, zIndex, initialFocusRef, catchOutside = false,
}: {
  open: boolean;
  panel: RefObject<HTMLDivElement>;
  close?: () => void;
  modal?: boolean;
  zIndex?: CSSProperties["zIndex"];
  initialFocusRef?: RefObject<HTMLElement>;
  catchOutside?: boolean;
}) {
  const host = useOverlayHost();
  const dismiss = useRef(close);
  // 子项的 autoFocus 可能早于布局副作用。
  const previous = open && typeof document !== "undefined" ? document.activeElement : null;
  useLayoutEffect(() => { dismiss.current = close; });
  useLayoutEffect(() => {
    const el = panel.current;
    if (!open || !el) return;
    const opener = previous;
    layers.push(el);
    if (modal && !el.contains(document.activeElement)) {
      const target = initialFocusRef?.current;
      if (target && el.contains(target)) target.focus({ preventScroll: true });
      if (!el.contains(document.activeElement)) el.focus({ preventScroll: true });
    }

    function keydown(event: KeyboardEvent) {
      if (event.isComposing || layers[layers.length - 1] !== el) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        dismiss.current?.();
      } else if (modal && event.key === "Tab" && el) {
        const stops = tabStops(el);
        const index = stops.indexOf(document.activeElement as HTMLElement);
        if (index < 0 || index === (event.shiftKey ? 0 : stops.length - 1)) {
          event.preventDefault();
          (stops[event.shiftKey ? stops.length - 1 : 0] ?? el).focus();
        }
      }
    }

    function outside(event: PointerEvent) {
      if (layers[layers.length - 1] === el && !el?.contains(event.target as Node)) dismiss.current?.();
    }

    document.addEventListener("keydown", keydown, true);
    if (catchOutside) document.addEventListener("pointerdown", outside, true);
    return () => {
      document.removeEventListener("keydown", keydown, true);
      document.removeEventListener("pointerdown", outside, true);
      const top = layers[layers.length - 1];
      layers.splice(layers.indexOf(el), 1);
      if (modal && top === el && opener instanceof HTMLElement && opener.isConnected && !el.contains(opener)) {
        opener.focus({ preventScroll: true });
      }
    };
  }, [open, host, modal, panel, catchOutside]);

  function render(content: ReactNode) {
    const layer = (
      <div className="mo-overlay" style={{ zIndex: zIndex ?? STACK_LEVEL }} {...(!open ? { inert: "" } : {})}
        onClick={stop} onDoubleClick={stop} onContextMenu={stop} onKeyDown={stop} onKeyUp={stop} onKeyPress={stop}
        onPointerDown={stop} onPointerUp={stop} onPointerMove={stop} onPointerCancel={stop}
        onPointerOver={stop} onPointerOut={stop} onMouseDown={stop} onMouseUp={stop} onMouseMove={stop}
        onMouseOver={stop} onMouseOut={stop} onTouchStart={stop} onTouchEnd={stop} onTouchMove={stop}
        onTouchCancel={stop} onFocus={stop} onBlur={stop} onChange={stop} onInput={stop} onSubmit={stop} onWheel={stop}>
        {content}
      </div>
    );
    return host ? createPortal(layer, host) : layer;
  }
  return { host, render };
}

export type PopupAnchor = HTMLElement | Rect | RefObject<HTMLElement> | null;
export type PopupProps = ComponentPropsWithoutRef<"div"> & {
  open: boolean;
  onClose: () => void;
  label: string;
  variant: "dialog" | "menu" | "tip";
  anchor?: PopupAnchor;
  placement?: Placement | "none";
  scrim?: boolean | string;
  halo?: number;
  liner?: ReactNode;
  zIndex?: CSSProperties["zIndex"];
};

function resolve(anchor?: PopupAnchor) {
  return anchor && "current" in anchor ? anchor.current : anchor;
}

/** 弹窗、菜单和统计提示。例：<Popup open={show} variant="menu" label="更多" anchor={ref} onClose={close}>…</Popup> */
export function Popup({ open, onClose, ...props }: PopupProps) {
  const { mounted, children: retained, onExitComplete } = usePresence(open, props);
  const { variant, anchor, placement, halo = 0, liner, scrim = variant === "dialog" && !halo,
    className, style, children, label, zIndex, ...rest } = retained;
  const tip = variant === "tip";
  const panel = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const frost = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const { host, render } = useOverlay({
    open, panel, close: onClose, modal: !tip, zIndex: zIndex ?? style?.zIndex, catchOutside: tip && !scrim,
  });
  const reduced = useReducedMotion();
  const from = useRef({ x: 1, y: 1 });
  const [scale] = useState(() => createSpringAnimation(0));

  useLayoutEffect(() => {
    const el = panel.current;
    const root = el?.parentElement;
    if (!open || !root || !el) return;
    function position() {
      if (!el || !root) return;
      const phone = root.getBoundingClientRect();
      const target = resolve(anchor);
      const rect = target instanceof HTMLElement ? target.getBoundingClientRect() : target;
      const size = { width: el.offsetWidth, height: el.offsetHeight };
      const bounds = { left: phone.left + EDGE, top: phone.top + EDGE,
        width: phone.width - EDGE * 2, height: phone.height - EDGE * 2 };
      let left = el.offsetLeft;
      let top = el.offsetTop;
      if (placement === "none" && el.dataset.placement) {
        delete el.dataset.placement;
        el.style.left = typeof style?.left === "number" ? style.left + "px" : style?.left ?? "";
        el.style.top = typeof style?.top === "number" ? style.top + "px" : style?.top ?? "";
        left = el.offsetLeft;
        top = el.offsetTop;
      } else if (placement !== "none") {
        const side = placement ?? (tip ? "top" : variant === "menu" ? "bottom-end" : "center");
        const centered = !rect || (!halo && variant === "dialog" && !placement);
        const pos = placeNear(centered ? bounds : rect, size, bounds, centered ? "center" : side);
        left = pos.left - phone.left;
        top = pos.top - phone.top;
        el.style.left = left + "px";
        el.style.top = top + "px";
        el.dataset.placement = pos.placement;
      }
      const box = { left: left + phone.left, top: top + phone.top, ...size };
      el.style.transformOrigin = originFor(rect ?? null, box);
      if (halo) from.current = rect ? cellScale(rect, size) : { x: 0.92, y: 0.92 };
      for (const extra of [paper.current, frost.current]) {
        if (!extra) continue;
        const pad = extra === frost.current ? halo : 0;
        Object.assign(extra.style, { left: left - pad + "px", top: top - pad + "px",
          width: size.width + pad * 2 + "px", height: size.height + pad * 2 + "px" });
      }
    }
    position();
    const observer = new ResizeObserver(position);
    observer.observe(el);
    observer.observe(root);
    const target = resolve(anchor);
    if (target instanceof HTMLElement) observer.observe(target);
    window.addEventListener("scroll", position, true);
    window.addEventListener("resize", position);
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", position, true);
      window.removeEventListener("resize", position);
    };
  }, [open, host, anchor, placement, tip, variant, halo, style?.left, style?.top, liner != null]);

  useLayoutEffect(() => () => { scale.stop(); }, [host, scale, !!halo]);

  const plainGlass = scrim === true;
  const animations = useRef<MotionHandle[]>([]);
  useLayoutEffect(() => () => animations.current.forEach(handle => handle.cancel()), [host]);
  useLayoutEffect(() => {
    const el = panel.current;
    if (!el) return;
    const duration = reduced ? 0 : open ? DURATION.base : DURATION.fast;
    const easing = open ? EASE.out : EASE.in;
    const handles: MotionHandle[] = [];
    function fade(node: HTMLElement | null, hidden: Keyframe = {}, delay = 0) {
      if (!node) return;
      const start = { opacity: 0, ...hidden };
      const handle = animateTo(node, open ? [start, {}] : [{}, start], {
        duration, easing, delay: open && !reduced ? delay : 0,
      });
      handles.push(handle);
      return handle;
    }
    if (!halo && plainGlass && !reduced && backdrop.current) {
      // 默认磨砂只在进场后段渐显，离场先淡出并保持透明直到弹窗卸载。
      const hidden = { opacity: 0 };
      handles.push(animateTo(backdrop.current, open
        ? [hidden, {}]
        : [{}, { ...hidden, offset: DURATION.press / duration }, hidden], {
        duration: open ? DURATION.fast : duration,
        delay: open ? DURATION.base - DURATION.fast : 0, easing,
      }));
    } else if (!halo) fade(backdrop.current);
    fade(paper.current, reduced ? {} : { rotate: "0deg", scale: 0.96 }, DURATION.base);
    if (halo) {
      const { x, y } = from.current;
      const veil = (t: number) => ({ opacity: progress(t, HALO_START, 1) });
      scale.to(open ? 1 : 0, SPRING.snappy, reduced, [
        [el, t => ({ scale: `${lerp(x, 1, t)} ${lerp(y, 1, t)}`, opacity: clamp(t * 2) })],
        [frost.current, veil],
        [backdrop.current, veil],
      ], open ? undefined : animated => {
        if (animated) flushSync(onExitComplete);
        else onExitComplete();
      });
    } else {
      const factor = variant === "menu" ? 0.86 : open ? 0.92 : 0.97;
      const handle = fade(el, reduced ? {} : { scale: factor });
      if (!open) void handle?.finished.then(done => { if (done) flushSync(onExitComplete); });
    }
    animations.current = handles;
  }, [open, host, variant, halo, reduced, scale, plainGlass, onExitComplete]);

  if (!mounted) return null;
  return render(<>
    {(!tip || scrim) && <div ref={backdrop} aria-hidden="true" onClick={onClose}
      onMouseDown={event => event.preventDefault()} className={"mo-scrim " + (typeof scrim === "string" ? scrim : scrim ? "nx-scrim" : "")} />}
    {!!halo && <div aria-hidden="true" className="mo-halo" ref={frost} style={{ "--mo-halo": halo + "px" } as CSSProperties} />}
    {liner != null && <div aria-hidden="true" {...{ inert: "" }} className="mo-liner" ref={paper}
      style={{ rotate: LINER_ANGLE }}>{liner}</div>}
    <div ref={panel} role={tip ? "status" : variant} aria-label={label}
      aria-modal={variant === "dialog" || undefined} tabIndex={tip ? undefined : -1} {...rest}
      className={"mo-popup " + (halo ? "mo-cell " : "") + (className ?? "")}
      style={{ ...style, ...(tip && !reduced && placement !== "none" && {
        transition: `left ${DURATION.fast}ms ${EASE.out}, top ${DURATION.fast}ms ${EASE.out}`,
      }) }}>
      {children}
    </div>
  </>);
}
