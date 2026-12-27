import { useLayoutEffect, useRef, type ComponentPropsWithoutRef } from "react";
import { ChevronDown } from "../home/icons";
import { useReducedMotion } from "./MotionRoot";
import { EASE } from "./tokens";
import { usePresence } from "./usePresence";
import "./list.css";

const COLLAPSE_MS = 240;
const TURN_MS = 200;

export type CollapseProps = ComponentPropsWithoutRef<"div"> & {
  open: boolean;
  keepMounted?: boolean;
  innerClassName?: string;
};

/** 折叠子任务或选择器。例：<Collapse open={expanded}>{rows}</Collapse> */
export function Collapse({ open, keepMounted, innerClassName, children, className = "", ...props }: CollapseProps) {
  const { mounted, children: content, onExitComplete } = usePresence(open, children);
  const reduced = useReducedMotion();
  const root = useRef<HTMLDivElement>(null);
  const previous = useRef(open);

  useLayoutEffect(() => {
    const changed = previous.current !== open;
    previous.current = open;
    const el = root.current;
    if (!el) return;
    const finish = () => {
      el.style.transition = "";
      el.removeAttribute("data-moving");
      if (!open) onExitComplete();
    };
    if (!changed || reduced) {
      el.toggleAttribute("data-open", open);
      finish();
      return;
    }
    // 首次挂载的内容要先以 0fr 布局。反向时让浏览器从过渡中的比例接续。
    el.setAttribute("data-moving", "");
    void el.offsetHeight;
    el.style.transition = `grid-template-rows ${COLLAPSE_MS}ms ${EASE.out}, opacity ${COLLAPSE_MS}ms ${EASE.out}`;
    el.toggleAttribute("data-open", open);
    const end = (event: TransitionEvent) => {
      if (event.target === el && event.propertyName === "grid-template-rows") finish();
    };
    el.addEventListener("transitionend", end);
    const timer = window.setTimeout(finish, COLLAPSE_MS + 40);
    return () => {
      window.clearTimeout(timer);
      el.removeEventListener("transitionend", end);
    };
  }, [open, reduced, onExitComplete]);

  if (!mounted && !keepMounted) return null;
  return (
    <div {...props} ref={root} className={"mo-collapse " + className}
      {...(!open ? { inert: "", "aria-hidden": true } : {})}>
      <div className="mo-collapse-inner">
        <div className={innerClassName}>{content}</div>
      </div>
    </div>
  );
}

export type ChevronTurnProps = ComponentPropsWithoutRef<"span"> & { open: boolean };

/** 跟随展开状态转动箭头。例：<ChevronTurn open={expanded} /> */
export function ChevronTurn({ open, children, style, ...props }: ChevronTurnProps) {
  const reduced = useReducedMotion();
  return (
    <span aria-hidden="true" {...props} style={{
      display: "inline-flex", rotate: open ? "180deg" : undefined,
      transition: reduced ? "none" : `rotate ${TURN_MS}ms ${EASE.out}`, ...style,
    }}>
      {children ?? <ChevronDown size={18} />}
    </span>
  );
}
