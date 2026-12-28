import { useLayoutEffect, useRef, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { useReducedMotion } from "./MotionRoot";
import { EASE } from "./tokens";
import "./stats.css";

const GLIDE_MS = 240;

export type GlideThumbProps = ComponentPropsWithoutRef<"div"> & {
  activeKey: string | number;
  thumbClassName?: string;
  /** 滑块里自己画的底，用来给它再加一层变形 */
  thumb?: ReactNode;
  variant?: "pill" | "underline";
};

/** 按 data-thumb-key 对齐滑块，例如 <GlideThumb activeKey="周"><button data-thumb-key="周">周</button></GlideThumb>。 */
export function GlideThumb({
  activeKey, thumbClassName = "", thumb: face, variant = "pill", className = "", children, ...props
}: GlideThumbProps) {
  const root = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLSpanElement>(null);
  const reduced = useReducedMotion();

  useLayoutEffect(() => {
    const el = root.current!;
    const indicator = thumb.current!;
    let items: HTMLElement[] = [];
    function place() {
      const active = items.find(button => button.dataset.thumbKey === String(activeKey));
      if (!active || !active.offsetWidth) {
        indicator.hidden = true;
        return;
      }
      // offset 不含按压缩放。平移配合真实宽高过渡，圆角不会被拉长。
      const left = active.offsetLeft, width = active.offsetWidth;
      const initial = indicator.hidden;
      const top = active.offsetTop, height = active.offsetHeight;
      const scroll = el.scrollLeft;
      let target = scroll;
      if (el.scrollWidth > el.clientWidth) {
        const right = left + width - el.clientWidth;
        const padding = getComputedStyle(el);
        if (left < scroll) target = left - parseFloat(padding.paddingLeft);
        else if (right > scroll) target = right + parseFloat(padding.paddingRight);
      }
      indicator.style.transitionDuration = (initial || reduced ? 0 : GLIDE_MS) + "ms";
      indicator.style.translate = `${left}px ${top}px`;
      indicator.style.width = width + "px";
      indicator.style.height = height + "px";
      indicator.hidden = false;
      if (target !== scroll) el.scrollTo({ left: target, behavior: reduced || initial ? "instant" : "smooth" });
    }
    const resize = new ResizeObserver(place);
    function observe() {
      resize.disconnect();
      items = Array.from(el.querySelectorAll<HTMLElement>("[data-thumb-key]"));
      resize.observe(el);
      items.forEach(item => resize.observe(item));
      place();
    }
    observe();
    const mutation = new MutationObserver(observe);
    mutation.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-thumb-key"] });
    return () => {
      resize.disconnect();
      mutation.disconnect();
    };
  }, [activeKey, reduced, children, className, variant]);

  return (
    <div {...props} ref={root} data-reduced={reduced} className={"mo-glide " + className}>
      <span ref={thumb} hidden aria-hidden="true" style={{ transitionTimingFunction: EASE.out }}
        className={`mo-glide-thumb mo-glide-${variant} ${thumbClassName}`}>{face}</span>
      {children}
    </div>
  );
}
