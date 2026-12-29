import { useCallback, useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type CSSProperties, type RefObject } from "react";
import { flushSync } from "react-dom";
import { useReducedMotion } from "./MotionRoot";
import { sheetDrag, sheetLayers, shouldDismiss } from "./overlay";
import { useOverlay } from "./Popup";
import { SPRING } from "./tokens";
import { useDrag } from "./useDrag";
import { usePresence } from "./usePresence";
import { createSpringAnimation, type Track } from "./useSpring";
import "./overlays.css";

const DRAG_ZONE = 72;

export type BottomSheetProps = ComponentPropsWithoutRef<"div"> & {
  open: boolean;
  onClose: () => void;
  label: string;
  dismissible?: boolean;
  scrimClassName?: string;
  /** 叠在另一个面板上时用：背后不压暗，换成越靠近面板越糊的渐变磨砂 */
  mist?: boolean;
  initialFocusRef?: RefObject<HTMLElement>;
  zIndex?: CSSProperties["zIndex"];
};

function scroller(target: Element, panel: HTMLElement) {
  for (let node: Element | null = target; node; node = node.parentElement) {
    if (node.scrollHeight > node.clientHeight && /^(auto|scroll|overlay)$/.test(getComputedStyle(node).overflowY)) {
      return node;
    }
    if (node === panel) break;
  }
  return null;
}

// 祖先带透明度时里面的模糊会失效，所以渐变磨砂逐层改透明度，外层只平移。
function frostLayers(frost: HTMLElement | null) {
  return frost?.classList.contains("mo-sheet-mist") ? [...frost.children] as HTMLElement[] : [frost];
}

/** 可下拉关闭的底部面板。例：<BottomSheet open={show} onClose={close} label="新建待办">…</BottomSheet> */
export function BottomSheet({ open, onClose, ...props }: BottomSheetProps) {
  const { mounted, children: retained, onExitComplete } = usePresence(open, props);
  const { dismissible = true, initialFocusRef, scrimClassName, mist = false, label, children, className, style, zIndex, ...rest } = retained;
  const panel = useRef<HTMLDivElement | null>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const tail = useRef<HTMLDivElement>(null);
  const close = dismissible ? onClose : undefined;
  const { host, render } = useOverlay({ open, panel, close, zIndex: zIndex ?? style?.zIndex, initialFocusRef });
  const frost = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const [motion] = useState(() => createSpringAnimation(1));
  const split = scrimClassName == null && !mist;

  function settle(show: boolean) {
    const el = panel.current;
    if (!el || !scrim.current || !tail.current) return;
    el.style.transform = style?.transform ?? "";
    tail.current.style.transform = "";
    scrim.current.style.opacity = "";
    const frosts = frostLayers(frost.current);
    for (const layer of frosts) if (layer) layer.style.opacity = "";
    motion.to(show ? 0 : 1, SPRING.sheet, reduced, [
      [el, t => ({ transform: sheetLayers(t).panel })],
      [scrim.current, t => ({ opacity: sheetLayers(t).dim })],
      [tail.current, t => ({ transform: sheetLayers(t).tail })],
      ...frosts.map((layer): Track => [layer, t => ({ opacity: sheetLayers(t)[mist ? "mist" : "frost"] })]),
    ], show ? undefined : animated => {
      if (animated) flushSync(onExitComplete);
      else onExitComplete();
    });
  }

  const drag = useRef({ zone: false, scroll: null as Element | null, start: 0, height: 1, origin: 0 as number | undefined });
  const bind = useDrag({
    axis: "y", enabled: open && dismissible,
    canStart(event) {
      const el = panel.current;
      if (!el || !(event.target instanceof Element)) return false;
      const zone = event.clientY - el.getBoundingClientRect().top <= DRAG_ZONE;
      const scroll = zone ? null : scroller(event.target, el);
      drag.current.zone = zone;
      drag.current.scroll = scroll;
      return !scroll || scroll.scrollTop <= 0;
    },
    shouldClaim: ({ dy }) => drag.current.zone || (dy > 0 && (drag.current.scroll?.scrollTop ?? 0) <= 0),
    onStart() {
      const height = panel.current?.offsetHeight || 1;
      drag.current.height = height;
      const { value, velocity } = motion.stop();
      drag.current.start = value;
      // 动画中接管时，判向前手指走过的距离不能再叠到当前画面。
      drag.current.origin = value || velocity ? undefined : 0;
    },
    onMove({ offset, velocity }) {
      const { start, height } = drag.current;
      drag.current.origin ??= offset;
      const value = sheetDrag(start, offset - drag.current.origin, height);
      motion.set(value, velocity / height);
      const frame = sheetLayers(value);
      if (panel.current) panel.current.style.transform = frame.panel;
      if (tail.current) tail.current.style.transform = frame.tail;
      if (scrim.current) scrim.current.style.opacity = String(frame.dim);
      for (const layer of frostLayers(frost.current)) if (layer) layer.style.opacity = String(mist ? frame.mist : frame.frost);
    },
    onEnd({ velocity, cancelled }) {
      const { height } = drag.current;
      // 先以回弹为默认目标。父级接受关闭时，退出弹簧会继承当前速度。
      const { value } = motion.stop();
      const dismiss = !cancelled && shouldDismiss(value * height, velocity, height);
      motion.set(value, velocity / height);
      settle(true);
      if (dismiss) onClose();
    },
  });
  const ref = useCallback((node: HTMLDivElement | null) => {
    panel.current = node;
    bind(node);
  }, [bind]);

  const sampled = useRef<HTMLElement>();
  useLayoutEffect(() => {
    const el = panel.current;
    if (!open) sampled.current = undefined;
    else if (el && tail.current && sampled.current !== el) {
      tail.current.style.background = getComputedStyle(el).background;
      sampled.current = el;
    }
  }, [open, host]);

  useLayoutEffect(() => {
    const el = panel.current;
    const extension = tail.current;
    const blur = frost.current;
    if (!el || !extension) return;
    // 两层都以面板的静态高度为准，百分比位移随尺寸自动更新。
    const observer = new ResizeObserver(([entry]) => {
      const height = entry.borderBoxSize?.[0]?.blockSize ?? el.offsetHeight;
      extension.style.height = height + "px";
      if (blur && mist) blur.style.transform = `translateY(calc(var(--mo-radius) - ${height}px))`;
      else if (blur) blur.style.height = `clamp(0px, calc(100% - ${height}px + var(--mo-radius)), 100%)`;
    });
    observer.observe(el, { box: "border-box" });
    return () => observer.disconnect();
  }, [mounted, host, split, mist]);

  useLayoutEffect(() => {
    if (mounted) settle(open);
    return () => { motion.stop(); };
  }, [mounted, open, motion, host, reduced, split, mist, dismissible, onExitComplete]);

  if (!mounted) return null;
  return render(<>
    {split && <div ref={frost} aria-hidden="true" className="mo-sheet-frost" />}
    {mist && <div ref={frost} aria-hidden="true" className="mo-sheet-mist"><div /><div /><div /></div>}
    <div ref={scrim} aria-hidden="true" onMouseDown={event => event.preventDefault()}
      className={"mo-scrim " + (scrimClassName ?? (mist ? "" : "mo-sheet-scrim mo-sheet-dim"))} onClick={close} />
    <div ref={tail} aria-hidden="true" className="mo-sheet-tail" />
    <div ref={ref} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}
      {...rest} className={"mo-sheet " + (className ?? "")} style={style}>
      {children}
    </div>
  </>);
}
