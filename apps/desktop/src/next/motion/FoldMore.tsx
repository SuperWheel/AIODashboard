import { useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { ChevronDown } from "../home/icons";
import { animateTo, type MotionHandle } from "./animate";
import { ChevronTurn } from "./Collapse";
import { useReducedMotion } from "./MotionRoot";
import { EASE } from "./tokens";
import "./list.css";

const FOLD_MS = 260;
const PEEK = 58;
/** 收起时胶囊在渐隐下面多占的高度：按钮 44，往上压 28，底边收回 4 */
const PILL_SPACE = 44 - 28 - 4;
/** 内容上方留出的点击余量，卡片右上角的「去看看」比一行字高 */
const LEAD = 10;
/** 渐隐到一半、快被胶囊压住的位置，离下沿多远。底边越过它的就算被藏起来 */
const DIM = 36;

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

/** 两种折叠共用的展开收起：高度、渐隐和收起时胶囊的位置。folded 是收起后的高度 */
function useFold(expanded: boolean, active: boolean, folded: number, reduced: boolean) {
  const viewport = useRef<HTMLDivElement>(null);
  const rows = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const previous = useRef(expanded);
  const running = useRef<MotionHandle>();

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
    const less = { height: folded + "px", marginBottom: "-28px", "--mo-fold-alpha": 0 };
    const full = { height: height + "px", marginBottom: "6px", "--mo-fold-alpha": 1 };
    el.style.height = expanded ? "" : less.height;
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
    const motion = animateTo(el, expanded ? [less, full] : [full, less],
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
  }, [expanded, active, folded, reduced]);
  useLayoutEffect(() => () => running.current?.cancel(), []);
  return { viewport, rows, button };
}

const windowClass = () =>
  typeof CSS !== "undefined" && "registerProperty" in CSS ? "mo-fold-window" : "mo-fold-window mo-fold-fallback";

/** 仅包住第六项起的行。例：<FoldMore expanded={more} onToggle={toggle} hiddenCount={2}>{rest}</FoldMore> */
export function FoldMore({
  expanded, onToggle, hiddenCount, peek = PEEK, renderPill, children, className = "", ...props
}: FoldMoreProps) {
  const reduced = useReducedMotion();
  const hasMore = hiddenCount > 0;
  const { viewport, rows, button } = useFold(expanded, hasMore, peek, reduced);

  if (!hasMore) return <div {...props} className={className}>{children}</div>;
  return (
    <div {...props} className={"mo-fold " + className} data-instant={reduced || undefined}>
      <div ref={viewport} className={windowClass()}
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

/**
 * 内容比可见区域的 share 还高时怎么收。content 和 room 都是像素，返回收起后的高度（含 LEAD），不用收时是 null。
 * 连胶囊一起不超过 room * share。
 */
export function foldHeight(content: number, room: number, share = 0.5): number | null {
  const limit = Math.floor(room * share);
  return limit > PEEK + PILL_SPACE && content > limit ? limit - PILL_SPACE + LEAD : null;
}

/** 键盘弹出时可见区域会变矮，折叠不跟着变：宽度不变就取见过的最高值 */
export function steadyRoom(last: { width: number; height: number }, width: number, height: number) {
  return { width, height: width === last.width ? Math.max(last.height, height) : height };
}

/** 一条露出多少才算看得见。bottoms 是各条底边离内容顶端的距离 */
export const countHidden = (bottoms: number[], folded: number) => bottoms.filter(bottom => bottom > folded - DIM).length;

/** 收起时看不清的部分点不到、也聚焦不到。line 是视口坐标，null 表示全部恢复 */
function fence(root: HTMLElement, line: number | null) {
  root.querySelectorAll("[data-fold-off]").forEach(el => {
    el.removeAttribute("data-fold-off");
    el.removeAttribute("inert");
  });
  if (line === null) return;
  const off: Element[] = [];
  const walk = (parent: Element) => {
    for (const el of parent.children) {
      const { top, bottom } = el.getBoundingClientRect();
      if (bottom <= line) continue;
      if (top >= line || !el.childElementCount || el.matches("button, a")) off.push(el);
      else walk(el);
    }
  };
  walk(root);
  off.forEach(el => {
    el.setAttribute("data-fold-off", "");
    el.setAttribute("inert", "");
  });
}

export type FoldTallProps = Omit<ComponentPropsWithoutRef<"div">, "onToggle"> & {
  expanded: boolean;
  onToggle(): void;
  /** 最高占所在滚动区域的几成 */
  share?: number;
};

/**
 * 按高度折叠：包住全部内容，超过滚动区域的一半才收起，样子和 FoldMore 一样。
 * 胶囊上的数字是没有完整露出的 [data-fold-item] 个数，没有标记就不写。
 * 例：<FoldTall expanded={more} onToggle={toggle}>{items}</FoldTall>
 */
export function FoldTall({ expanded, onToggle, share = 0.5, children, className = "", ...props }: FoldTallProps) {
  const reduced = useReducedMotion();
  const [plan, setPlan] = useState<{ height: number | null; hidden: number }>({ height: null, hidden: 0 });
  const { viewport, rows, button } = useFold(expanded, plan.height !== null, plan.height ?? 0, reduced);
  const room = useRef({ width: 0, height: 0 });
  const seen = useRef("");
  const update = useRef(() => {});

  // 直接写样式，外层量高度时已经是收好的；放在 useFold 之后，它要先读到变化前的位置
  useLayoutEffect(() => {
    update.current = () => {
      const el = viewport.current;
      const content = rows.current;
      const scroll = el && scrollParent(el);
      if (!el || !content || !scroll) return;
      const root = el.parentElement!;
      // 胶囊要下一次渲染才有，先把它的位置空出来，对话滚到底时才不会少算一截
      const reserve = () => {
        root.style.paddingBottom = root.hasAttribute("data-foldable") && !button.current ? "44px" : "";
      };
      reserve();
      room.current = steadyRoom(room.current, scroll.clientWidth, scroll.clientHeight);
      const key = [content.offsetHeight, room.current.height, share, expanded].join();
      if (key === seen.current) return;
      seen.current = key;
      const height = foldHeight(content.offsetHeight - LEAD, room.current.height, share);
      const shut = height !== null && !expanded;
      root.toggleAttribute("data-foldable", height !== null);
      reserve();
      el.style.height = shut ? height + "px" : "";
      el.toggleAttribute("data-expanded", !shut);
      if (height === null) el.removeAttribute("data-moving");
      const { top } = content.getBoundingClientRect();
      const bottoms = height === null ? [] : Array.from(content.querySelectorAll("[data-fold-item]"),
        item => item.getBoundingClientRect().bottom - top);
      fence(content, shut ? top + height - DIM : null);
      const hidden = height === null ? 0 : countHidden(bottoms, height);
      setPlan(old => old.height === height && old.hidden === hidden ? old : { height, hidden });
    };
    update.current();
  });
  useLayoutEffect(() => {
    const scroll = viewport.current && scrollParent(viewport.current);
    if (typeof ResizeObserver === "undefined" || !rows.current || !scroll) return;
    // 赶在这一帧画出来之前收好
    const observer = new ResizeObserver(() => flushSync(() => update.current()));
    observer.observe(rows.current);
    observer.observe(scroll);
    return () => observer.disconnect();
  }, [rows, viewport]);

  const { height, hidden } = plan;
  return (
    <div {...props} className={"mo-fold mo-fold-tall " + className} data-instant={reduced || undefined}>
      <div ref={viewport} className={windowClass()}>
        <div ref={rows} className="mo-fold-rows">{children}</div>
      </div>
      {height !== null && (
        <button ref={button} type="button" className="mo-fold-toggle" aria-expanded={expanded} onClick={onToggle}>
          <span className="mo-fold-pill">
            <span className="sr-only">{expanded ? "收起" : hidden ? `展示更多，还有 ${hidden} 项` : "展示更多"}</span>
            <span className="mo-fold-labels" aria-hidden="true">
              <span aria-hidden={expanded}>展示更多{hidden > 0 && <span className="mo-fold-count nx-num">{hidden}</span>}</span>
              <span aria-hidden={!expanded}>收起</span>
            </span>
            <ChevronTurn open={expanded}><ChevronDown size={16} /></ChevronTurn>
          </span>
        </button>
      )}
    </div>
  );
}
