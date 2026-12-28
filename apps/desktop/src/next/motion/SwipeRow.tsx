import {
  useCallback, useLayoutEffect, useRef, type ComponentPropsWithoutRef, type CSSProperties,
  type KeyboardEvent, type MouseEvent, type ReactNode,
} from "react";
import { EditIcon, TrashIcon } from "../home/icons";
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
  onEdit?(): void;
  onDelete(via: "tap" | "swipe"): void;
  disabled?: boolean;
  onOffset(offset: number, width: number): void;
};

/** 自定义卡面时分发手势。例：const { rowProps, editProps, deleteProps } = useSwipeDelete(options) */
export function useSwipeDelete({ open, onOpenChange, onEdit, onDelete, onOffset, disabled }: SwipeDeleteOptions) {
  const width = useRef(0);
  const start = useRef(0);
  const dragging = useRef(false);
  const crossed = useRef(false);
  const thresholds = onEdit ? SWIPE : SWIPE.single;
  const target = open ? thresholds.reveal : 0;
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
      const full = value >= thresholds.full;
      if (full && !crossed.current) navigator.vibrate?.(8);
      crossed.current = full;
      x.set(value);
    },
    onEnd({ offset, velocity, cancelled }) {
      dragging.current = false;
      if (cancelled) return x.to(target);
      const value = swipeOffset(start.current - offset, width.current);
      const outcome = swipeSettle(value, -velocity, thresholds);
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
  }, [target, x, disabled, thresholds]);

  function onClickCapture(event: MouseEvent<HTMLElement>) {
    if (!open || disabled || (event.target as Element).closest("[data-mo-edit], [data-mo-delete]")) return;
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
  function actionProps(action?: () => void) {
    return {
      type: "button" as const, disabled: disabled || !open || !action,
      "aria-hidden": !open || !action, onClick(event: MouseEvent<HTMLElement>) {
        event.stopPropagation();
        if (open && !disabled) action?.();
      },
    };
  }
  return {
    rowProps: {
      ref, "data-mo-swipe": "", tabIndex: disabled ? undefined : 0,
      style: { touchAction: "pan-y" }, onClickCapture, onKeyDown,
    },
    editProps: { ...actionProps(onEdit), "data-mo-edit": "" },
    deleteProps: { ...actionProps(() => onDelete("tap")), "data-mo-delete": "" },
  };
}

export type SwipeRowProps = ComponentPropsWithoutRef<"div"> & Omit<SwipeDeleteOptions, "onOffset"> & {
  radius?: number;
  plateClassName?: string;
  plateStyle?: CSSProperties;
  editLabel?: string;
  label?: string;
  fullLabel?: string;
  behind?: ReactNode;
};

/** 左滑露出操作钮。传入 onEdit 时，在删除钮左侧显示编辑钮。 */
export function SwipeRow({
  open, onOpenChange, onEdit, onDelete, disabled, radius = 14, plateClassName = "", plateStyle,
  editLabel = "编辑", label = "删除", fullLabel = "松手删除", behind, children, className = "", style,
  onClickCapture, onKeyDown, ...props
}: SwipeRowProps) {
  const reduced = useReducedMotion();
  const thresholds = onEdit ? SWIPE : SWIPE.single;
  const plate = useRef<HTMLDivElement>(null);
  const edit = useRef<HTMLButtonElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const back = useRef<HTMLDivElement>(null);
  const onOffset = useCallback((offset: number, width: number) => {
    const front = plate.current;
    const action = button.current;
    if (!front || !action) return;
    const metrics = buttonMetrics(offset, width, thresholds);
    const stops = maskStops(offset, width, thresholds);
    front.style.setProperty("--mo-offset", offset + "px");
    front.toggleAttribute("data-shifted", offset !== 0);
    front.toggleAttribute("data-masked", !!stops);
    if (stops) {
      const { first, second, end, firstAlpha, secondAlpha, blur } = stops;
      front.style.setProperty("--mo-swipe-mask",
        `linear-gradient(90deg, transparent 0%, rgb(0 0 0 / ${firstAlpha}) ${first}%, rgb(0 0 0 / ${secondAlpha}) ${second}%, #000 ${end}%)`);
      front.style.setProperty("--mo-swipe-blur", blur + "%");
    } else {
      front.style.setProperty("--mo-swipe-mask", "none");
    }
    if (edit.current) {
      edit.current.style.scale = metrics.editScale === 1 ? "" : String(metrics.editScale);
      edit.current.style.opacity = metrics.editOpacity === 1 ? "" : String(metrics.editOpacity);
    }
    action.style.width = metrics.width + "px";
    action.style.scale = metrics.scale === 1 ? "" : String(metrics.scale);
    action.style.opacity = metrics.opacity === 1 ? "" : String(metrics.opacity);
    action.toggleAttribute("data-full", metrics.full);
    if (back.current) back.current.style.opacity = metrics.opacity ? String(1 - 0.4 * metrics.opacity) : "";
  }, [thresholds]);
  const { rowProps, editProps, deleteProps } = useSwipeDelete({
    open, onOpenChange, onEdit, onDelete, disabled, onOffset,
  });

  return (
    <div {...rowProps} {...props} className={"mo-swipe " + className} style={{ ...rowProps.style, ...style }}
      onClickCapture={event => {
        rowProps.onClickCapture(event);
        if (!event.isPropagationStopped()) onClickCapture?.(event);
      }}
      onKeyDown={event => { onKeyDown?.(event); rowProps.onKeyDown(event); }}>
      {behind && <div aria-hidden="true" {...{ inert: "" }} className="mo-swipe-behind" ref={back}>{behind}</div>}
      {onEdit && (
        <button {...editProps} ref={edit} aria-label={editLabel} className="mo-swipe-edit"
          style={{ right: SWIPE.buttonSize + 2 * SWIPE.inset, width: SWIPE.buttonSize, height: SWIPE.buttonSize }}>
          <EditIcon size={22} />
        </button>
      )}
      <button {...deleteProps} ref={button} aria-label={label} className="mo-swipe-delete"
        data-instant={reduced || undefined} style={{ right: SWIPE.inset, height: SWIPE.buttonSize }}>
        <span>{fullLabel}</span>
        <TrashIcon size={22} />
      </button>
      <div ref={plate} className={"mo-swipe-plate " + plateClassName} style={{ borderRadius: radius, ...plateStyle }}>
        <div className="mo-swipe-mask">
          <div className="mo-swipe-content" {...(open ? { inert: "" } : {})}>{children}</div>
        </div>
      </div>
    </div>
  );
}
