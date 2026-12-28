import { useLayoutEffect, useRef, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { ChevronDown } from "../home/icons";
import { animateTo, type MotionHandle } from "./animate";
import { ChevronTurn } from "./Collapse";
import { useReducedMotion } from "./MotionRoot";
import { EASE } from "./tokens";
import "./list.css";

const FOLD_MS = 260;
const PEEK = 58;

export type FoldMoreProps = Omit<ComponentPropsWithoutRef<"div">, "onToggle"> & {
  expanded: boolean;
  onToggle(): void;
  hiddenCount: number;
  peek?: number;
  renderPill?(expanded: boolean, hiddenCount: number): ReactNode;
};

function scrollParent(node: HTMLElement) {
  for (let p = node.parentElement; p; p = p.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
  }
  return document.scrollingElement;
}

/** 仅包住第六项起的行。例：<FoldMore expanded={more} onToggle={toggle} hiddenCount={2}>{rest}</FoldMore> */
export function FoldMore({
  expanded, onToggle, hiddenCount, peek = PEEK, renderPill, children, className = "", ...props
}: FoldMoreProps) {
  const reduced = useReducedMotion();
  const viewport = useRef<HTMLDivElement>(null);
  const rows = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const previous = useRef(expanded);
  const running = useRef<MotionHandle>();
  const hasMore = hiddenCount > 0;

  useLayoutEffect(() => {
    const el = viewport.current;
    const pill = button.current;
    const wasOpen = previous.current;
    previous.current = expanded;
    if (!el || !pill || !rows.current) {
      running.current?.cancel();
      return;
    }
    const changed = expanded !== wasOpen;
    const scroll = changed && !expanded ? scrollParent(pill) : null;
    const anchor = scroll ? pill.getBoundingClientRect().top : 0;
    const height = changed && !reduced ? rows.current.getBoundingClientRect().height : 0;
    const folded = { height: peek + "px", marginBottom: "-28px", "--mo-fold-alpha": 0 };
    const full = { height: height + "px", marginBottom: "6px", "--mo-fold-alpha": 1 };
    el.style.height = expanded ? "" : folded.height;
    el.toggleAttribute("data-expanded", expanded);
    const adjust = () => {
      if (scroll && scroll.scrollTop > 0) scroll.scrollTop += pill.getBoundingClientRect().top - anchor;
    };
    if (!changed || reduced) {
      running.current?.cancel();
      el.removeAttribute("data-moving");
      adjust();
      return;
    }
    el.setAttribute("data-moving", "");
    const motion = animateTo(el, expanded ? [folded, full] : [full, folded],
      { duration: FOLD_MS, easing: EASE.out });
    running.current = motion;
    // 只在收起期间补偿胶囊上移的距离，滚动到顶后由胶囊继续移动。
    let frame = 0;
    const follow = () => {
      adjust();
      if (scroll && scroll.scrollTop > 0) frame = requestAnimationFrame(follow);
    };
    if (scroll) frame = requestAnimationFrame(follow);
    void motion.finished.then(ok => {
      if (!ok || motion !== running.current) return;
      cancelAnimationFrame(frame);
      el.removeAttribute("data-moving");
      adjust();
    });
    return () => cancelAnimationFrame(frame);
  }, [expanded, hasMore, peek, reduced]);
  useLayoutEffect(() => () => running.current?.cancel(), []);

  if (!hasMore) return <div {...props} className={className}>{children}</div>;
  const canMask = typeof CSS !== "undefined" && "registerProperty" in CSS;
  return (
    <div {...props} className={"mo-fold " + className} data-instant={reduced || undefined}>
      <div ref={viewport} className={canMask ? "mo-fold-window" : "mo-fold-window mo-fold-fallback"}
        {...(!expanded ? { inert: "", "aria-hidden": true } : {})}>
        <div ref={rows} className="mo-fold-rows">{children}</div>
      </div>
      <button ref={button} type="button" className="mo-fold-toggle" aria-expanded={expanded} onClick={onToggle}>
        {renderPill ? renderPill(expanded, hiddenCount) : (
          <span className="mo-fold-pill">
            <span className="mo-fold-labels">
              <span aria-hidden={expanded}>展示更多<span className="mo-fold-count nx-num">{hiddenCount}</span></span>
              <span aria-hidden={!expanded}>收起</span>
            </span>
            <ChevronTurn open={expanded}><ChevronDown size={16} /></ChevronTurn>
          </span>
        )}
      </button>
    </div>
  );
}
