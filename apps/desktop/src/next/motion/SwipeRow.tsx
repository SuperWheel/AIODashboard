import {
  useCallback, useLayoutEffect, useRef, type ComponentPropsWithoutRef, type CSSProperties,
  type KeyboardEvent, type MouseEvent, type ReactNode,
} from "react";
import { useReducedMotion } from "./MotionRoot";
import { clamp } from "./physics";
import { buttonMetrics, maskStops, swipeOffset, swipeSettle } from "./swipe";
import { SWIPE } from "./tokens";
import { useDrag } from "./useDrag";
import { useSpringValue } from "./useSpring";
import "./list.css";

const MAX_RELEASE_SPEED = 1400;

export type SwipeDeleteOptions = {
  open: boolean;
  onOpenChange(open: boolean): void;
  onDelete(via: "tap" | "swipe"): void;
  disabled?: boolean;
  onOffset(offset: number, width: number): void;
};

/** 自定义卡面时分发手势。例：const { rowProps, deleteProps } = useSwipeDelete(options) */
export function useSwipeDelete({ open, onOpenChange, onDelete, onOffset, disabled }: SwipeDeleteOptions) {
  const width = useRef(0);
  const start = useRef(0);
  const dragging = useRef(false);
  const crossed = useRef(false);
  const target = open ? SWIPE.reveal : 0;
  const x = useSpringValue(target, value => onOffset(value, width.current));

  const drag = useDrag({
    axis: "x", enabled: !disabled,
    canStart: event => (event.target as Element).closest("[data-mo-swipe]") === event.currentTarget,
    onStart() {
      dragging.current = true;
      x.stop();
      start.current = x.get();
      crossed.current = false;
    },
    onMove({ offset }) {
      const value = swipeOffset(start.current - offset, width.current);
      const full = value >= SWIPE.full;
      if (full && !crossed.current) navigator.vibrate?.(8);
      crossed.current = full;
      x.set(value);
    },
    onEnd({ offset, velocity, cancelled }) {
      dragging.current = false;
      if (cancelled) return x.to(target);
      const value = swipeOffset(start.current - offset, width.current);
      const outcome = swipeSettle(value, -velocity);
      x.set(value);
      // 先回到受控位置，父级接受新状态时沿用松手速度改道。
      x.to(target, { velocity: clamp(-velocity, -MAX_RELEASE_SPEED, MAX_RELEASE_SPEED) });
      if ((outcome !== "closed") !== open) onOpenChange(!open);
      if (outcome === "delete") onDelete("swipe");
    },
  });

  const listener = useRef(onOffset);
  useLayoutEffect(() => { listener.current = onOffset; }, [onOffset]);
  const node = useRef<HTMLElement | null>(null);
  const ref = useCallback((el: HTMLElement | null) => {
    node.current = el;
    drag(el);
    if (!el) x.stop();
  }, [drag, x]);
  useLayoutEffect(() => {
    const el = node.current;
    if (!el) return;
    const measure = () => {
      width.current = el.clientWidth;
      listener.current(x.get(), width.current);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [x]);
  useLayoutEffect(() => {
    if (!dragging.current) x.to(target);
  }, [target, x, disabled]);

  // useDrag 在捕获阶段监听 blur，跨行按下产生的焦点切换会取消刚开始的拖动。
  function onMouseDownCapture(event: MouseEvent<HTMLElement>) {
    if (disabled || event.button !== 0 || document.activeElement === document.body) return;
    if (!(event.target as Element).closest("input, textarea, select, [contenteditable], [data-no-drag], [data-mo-delete]")) {
      event.preventDefault();
    }
  }
  function onClickCapture(event: MouseEvent<HTMLElement>) {
    if (!open || disabled || (event.target as Element).closest("[data-mo-delete]")) return;
    event.preventDefault();
    event.stopPropagation();
    onOpenChange(false);
  }
  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (disabled || event.defaultPrevented || event.target !== event.currentTarget ||
        event.repeat || event.nativeEvent.isComposing) return;
    if (event.key === "Backspace" || event.key === "Delete") {
      event.preventDefault();
      event.stopPropagation();
      onDelete("tap");
    } else if (open && event.key === "Escape") {
      event.preventDefault();
      onOpenChange(false);
    }
  }
  return {
    rowProps: {
      ref, "data-mo-swipe": "", tabIndex: disabled ? undefined : 0,
      style: { touchAction: "pan-y" }, onMouseDownCapture, onClickCapture, onKeyDown,
    },
    deleteProps: {
      type: "button" as const, "data-mo-delete": "", disabled: disabled || !open,
      "aria-hidden": !open, onClick(event: MouseEvent<HTMLElement>) {
        event.stopPropagation();
        if (open && !disabled) onDelete("tap");
      },
    },
  };
}

export type SwipeRowProps = ComponentPropsWithoutRef<"div"> & Omit<SwipeDeleteOptions, "onOffset"> & {
  radius?: number;
  plateClassName?: string;
  plateStyle?: CSSProperties;
  label?: string;
  fullLabel?: string;
  behind?: ReactNode;
};

/** 左滑露出删除钮。例：<SwipeRow open={open} onOpenChange={setOpen} onDelete={confirmDelete}>{row}</SwipeRow> */
export function SwipeRow({
  open, onOpenChange, onDelete, disabled, radius = 14, plateClassName = "", plateStyle,
  label = "删除", fullLabel = "松手删除", behind, children, className = "", style,
  onMouseDownCapture, onClickCapture, onKeyDown, ...props
}: SwipeRowProps) {
  const reduced = useReducedMotion();
  const plate = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const back = useRef<HTMLDivElement>(null);
  const onOffset = useCallback((offset: number, width: number) => {
    const front = plate.current;
    const action = button.current;
    if (!front || !action) return;
    const metrics = buttonMetrics(offset, width);
    const stops = maskStops(offset, width);
    front.style.setProperty("--mo-offset", offset + "px");
    front.toggleAttribute("data-shifted", offset !== 0);
    front.toggleAttribute("data-masked", !!stops);
    front.style.setProperty("--mo-swipe-mask", stops
      ? `linear-gradient(90deg, transparent, rgb(0 0 0 / .18) ${stops[0]}%, rgb(0 0 0 / .66) ${stops[1]}%, #000 ${stops[2]}%)`
      : "none");
    action.style.width = metrics.width + "px";
    action.style.scale = metrics.scale === 1 ? "" : String(metrics.scale);
    action.style.opacity = metrics.opacity === 1 ? "" : String(metrics.opacity);
    action.toggleAttribute("data-full", metrics.full);
    if (back.current) back.current.style.opacity = metrics.opacity ? String(1 - 0.4 * metrics.opacity) : "";
  }, []);
  const { rowProps, deleteProps } = useSwipeDelete({ open, onOpenChange, onDelete, disabled, onOffset });

  return (
    <div {...rowProps} {...props} className={"mo-swipe " + className} style={{ ...rowProps.style, ...style }}
      onMouseDownCapture={event => { onMouseDownCapture?.(event); rowProps.onMouseDownCapture(event); }}
      onClickCapture={event => {
        rowProps.onClickCapture(event);
        if (!event.isPropagationStopped()) onClickCapture?.(event);
      }}
      onKeyDown={event => { onKeyDown?.(event); rowProps.onKeyDown(event); }}>
      {behind && <div aria-hidden="true" {...{ inert: "" }} className="mo-swipe-behind" ref={back}>{behind}</div>}
      <button {...deleteProps} ref={button} aria-label={label} className="mo-swipe-delete"
        data-instant={reduced || undefined} style={{ right: SWIPE.inset, height: SWIPE.buttonSize }}>
        <span>{fullLabel}</span>
        <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
          <path d="M10.5 2.75h3a1.5 1.5 0 0 1 1.5 1.5V5h3.75a1.25 1.25 0 0 1 0 2.5H5.25a1.25 1.25 0 0 1 0-2.5H9v-.75a1.5 1.5 0 0 1 1.5-1.5z"/>
          <path fillRule="evenodd" d="M6 9h12l-.82 10.2a2.25 2.25 0 0 1-2.24 2.05H9.06a2.25 2.25 0 0 1-2.24-2.05L6 9zm4 2.75a.8.8 0 0 0-.8.8v5.2a.8.8 0 0 0 1.6 0v-5.2a.8.8 0 0 0-.8-.8zm4 0a.8.8 0 0 0-.8.8v5.2a.8.8 0 0 0 1.6 0v-5.2a.8.8 0 0 0-.8-.8z"/>
        </svg>
      </button>
      <div ref={plate} className={"mo-swipe-plate " + plateClassName} style={{ borderRadius: radius, ...plateStyle }}>
        <div className="mo-swipe-mask">
          <div className="mo-swipe-content" {...(open ? { inert: "" } : {})}>{children}</div>
        </div>
      </div>
    </div>
  );
}
