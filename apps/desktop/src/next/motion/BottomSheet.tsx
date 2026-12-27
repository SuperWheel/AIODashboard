import { useCallback, useLayoutEffect, useRef, type ComponentPropsWithoutRef, type CSSProperties, type RefObject } from "react";
import { clamp, rubberBand } from "./physics";
import { shouldDismiss } from "./overlay";
import { useOverlay } from "./Popup";
import { SPRING } from "./tokens";
import { useDrag } from "./useDrag";
import { usePresence } from "./usePresence";
import { useSpringValue } from "./useSpring";
import "./overlays.css";

const DRAG_ZONE = 72;

export type BottomSheetProps = ComponentPropsWithoutRef<"div"> & {
  open: boolean;
  onClose: () => void;
  label: string;
  dismissible?: boolean;
  scrimClassName?: string;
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

/** 可下拉关闭的底部面板。例：<BottomSheet open={show} onClose={close} label="新建待办">…</BottomSheet> */
export function BottomSheet({ open, onClose, ...props }: BottomSheetProps) {
  const { mounted, children: retained, onExitComplete } = usePresence(open, props);
  const { dismissible = true, initialFocusRef, scrimClassName, label, children, className, style, zIndex, ...rest } = retained;
  const panel = useRef<HTMLDivElement | null>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const tail = useRef<HTMLDivElement>(null);
  const close = dismissible ? onClose : undefined;
  const { host, render } = useOverlay({ open, panel, close, zIndex: zIndex ?? style?.zIndex, initialFocusRef });
  // 归一化位移让自适应高度的面板也能在内容改变时完全退场。
  const motion = useSpringValue(1, fraction => {
    const el = panel.current;
    if (!el || !scrim.current || !tail.current) return;
    el.style.translate = fraction ? `0 ${fraction * 100}%` : String(style?.translate ?? "");
    scrim.current.style.opacity = fraction > 0 ? String(1 - clamp(fraction)) : "";
    // 即使面板本身裁切溢出内容，向上拉时底部也有同色延伸。
    tail.current.style.height = fraction < 0 ? Math.ceil(-fraction * el.offsetHeight) + 1 + "px" : "";
  });

  const drag = useRef({ zone: false, scroll: null as Element | null, start: 0, height: 1 });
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
      drag.current.start = motion.get() * height;
      motion.stop();
    },
    onMove({ offset }) {
      const { start, height } = drag.current;
      const y = start + offset;
      motion.set((y < 0 ? rubberBand(y, height) : y) / height);
    },
    onEnd({ velocity, cancelled }) {
      const { height } = drag.current;
      // 先以回弹为默认目标。父级接受关闭时，退出弹簧会继承当前速度。
      const dismiss = !cancelled && shouldDismiss(motion.get() * height, velocity, height);
      motion.to(0, { spring: SPRING.sheet, velocity: velocity / height });
      if (dismiss) onClose();
    },
  });
  const ref = useCallback((node: HTMLDivElement | null) => {
    panel.current = node;
    bind(node);
  }, [bind]);

  useLayoutEffect(() => {
    if (panel.current && tail.current) tail.current.style.background = getComputedStyle(panel.current).background;
  });
  useLayoutEffect(() => {
    if (mounted) motion.set(motion.get());
  }, [mounted, motion, host]);
  useLayoutEffect(() => {
    if (!panel.current) return;
    motion.to(open ? 0 : 1, { spring: SPRING.sheet, onRest: open ? undefined : onExitComplete });
  }, [open, motion, host, onExitComplete]);

  if (!mounted) return null;
  return render(<>
    <div ref={scrim} aria-hidden="true" onMouseDown={event => event.preventDefault()}
      className={"mo-scrim " + (scrimClassName ?? "mo-sheet-scrim")} onClick={close} />
    <div ref={tail} aria-hidden="true" className="mo-sheet-tail" />
    <div ref={ref} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}
      {...rest} className={"mo-sheet " + (className ?? "")} style={style}>
      {children}
    </div>
  </>);
}
