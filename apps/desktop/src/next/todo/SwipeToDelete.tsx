import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { Trash } from "../home/icons";
import { DANGER } from "./danger";
import { decideAxis, dragInset, REVEAL, settle, swipeLook } from "./swipe";

const EASE = "220ms cubic-bezier(0.2, 0.8, 0.2, 1)";

/** 滑动松手后浏览器可能补发 click，不拦会顺手点到勾选框。 */
function swallowClick(): void {
  const guard = new AbortController();
  const stop = () => guard.abort();
  window.addEventListener("click", (event) => {
    stop();
    event.preventDefault();
    event.stopImmediatePropagation();
  }, { capture: true, signal: guard.signal });
  window.addEventListener("pointerdown", stop, { capture: true, signal: guard.signal });
  window.setTimeout(stop, 400);
}

export interface SwipeToDeleteProps {
  /** 右边的圆形删除钮是否露着 */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 点了删除钮，或拉到「松手删除」后松手。这里只是请求，确认窗由外面弹 */
  onRequestDelete: () => void;
  /** 卡片外形：圆角、底色、边线。左滑时外形保持完整，只有里面的内容变虚 */
  frame: { className?: string; style?: CSSProperties };
  /** 垫在卡片后面、跟着一起变窄的东西（父任务的叠卡） */
  backdrop?: ReactNode;
  children: ReactNode;
}

export default function SwipeToDelete({
  open,
  onOpenChange,
  onRequestDelete,
  frame,
  backdrop,
  children,
}: SwipeToDeleteProps) {
  const root = useRef<HTMLDivElement>(null);
  const gesture = useRef<AbortController | null>(null);
  /** 手指还按着时的位置；null = 停在合上或打开 */
  const [drag, setDrag] = useState<number | null>(null);
  const inset = drag ?? (open ? REVEAL : 0);
  const look = swipeLook(inset);
  const latest = useRef({ onOpenChange, onRequestDelete });
  latest.current = { onOpenChange, onRequestDelete };

  useEffect(() => () => gesture.current?.abort(), []);

  // 点别处就合上；确认窗开着时留着，取消后由外面合上
  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      const { target } = event;
      if (!(target instanceof Element)) return;
      if (root.current?.contains(target) || target.closest("[data-swipe-keep]")) return;
      latest.current.onOpenChange(false);
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [open]);

  function onPointerDownCapture(event: ReactPointerEvent) {
    if (!event.isPrimary || event.button !== 0) return;
    // 露着删除钮时，按卡片只用来收起，不触发里面的长按
    if (open) event.stopPropagation();
    gesture.current?.abort();
    const current = new AbortController();
    gesture.current = current;
    const options = { capture: true, signal: current.signal };
    const { pointerId, clientX, clientY, timeStamp } = event;
    const from = open ? REVEAL : 0;
    let swiping = false;
    let originX = clientX;
    let position = from;
    let last = { x: clientX, t: timeStamp };
    let velocity = 0;

    window.addEventListener("pointermove", (e) => {
      if (e.pointerId !== pointerId) return;
      if (!swiping) {
        const axis = decideAxis(e.clientX - clientX, e.clientY - clientY, e.timeStamp - timeStamp, open);
        if (axis === "none") current.abort();
        if (axis !== "swipe") return;
        swiping = true;
        originX = e.clientX;
      }
      if (e.timeStamp > last.t) velocity = (last.x - e.clientX) / (e.timeStamp - last.t);
      last = { x: e.clientX, t: e.timeStamp };
      position = dragInset(from + originX - e.clientX);
      setDrag(position);
    }, options);
    window.addEventListener("pointerup", (e) => {
      if (e.pointerId !== pointerId) return;
      current.abort();
      if (!swiping) return;
      swallowClick();
      setDrag(null);
      // 停住再松手的不算甩
      const result = settle(position, e.timeStamp - last.t > 80 ? 0 : velocity);
      latest.current.onOpenChange(result !== "closed");
      if (result === "confirm") latest.current.onRequestDelete();
    }, options);
    window.addEventListener("pointercancel", (e) => {
      if (e.pointerId !== pointerId) return;
      current.abort();
      setDrag(null);
    }, options);
  }

  const move = drag === null ? EASE : undefined;
  const [a, b, c] = look.fade;
  const mask = inset > 0
    ? `linear-gradient(90deg, transparent 0%, rgb(0 0 0 / 0.18) ${a}%, rgb(0 0 0 / 0.66) ${b}%, #000 ${c}%)`
    : undefined;
  const veil = "linear-gradient(90deg, #000 0%, rgb(0 0 0 / 0.6) 45%, transparent 100%)";

  return (
    <div ref={root} className="relative touch-pan-y" onPointerDownCapture={onPointerDownCapture}>
      {inset > 0 && (
        <button
          type="button"
          aria-label={look.armed ? "松手删除" : "删除"}
          onClick={onRequestDelete}
          className={`absolute top-1/2 right-[8px] flex -translate-y-1/2 items-center gap-[8px] overflow-hidden rounded-[24px] text-[15px] leading-none font-semibold whitespace-nowrap ${
            look.armed ? "justify-end pr-[18px]" : "justify-center"
          }`}
          style={{
            ...DANGER,
            ...look.button,
            transition: move && `width ${move}, height ${move}, opacity ${move}`,
          }}
        >
          {look.armed && "松手删除"}
          <Trash size={22} />
        </button>
      )}
      <div className="relative" style={{ marginRight: inset, transition: move && `margin ${move}` }}>
        {backdrop}
        <div
          className={`relative ${inset > 0 ? "overflow-hidden" : ""} ${frame.className ?? ""}`}
          style={frame.style}
          onClickCapture={(event) => {
            if (!open) return;
            event.preventDefault();
            event.stopPropagation();
            onOpenChange(false);
          }}
        >
          <div style={{ maskImage: mask, WebkitMaskImage: mask }}>
            <div
              style={{
                width: `calc(100% + ${inset}px)`,
                transform: inset > 0 ? `translateX(${-inset}px)` : undefined,
                transition: move && `width ${move}, transform ${move}`,
              }}
            >
              {children}
            </div>
          </div>
          {inset > 0 && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-[1px] left-[1px] rounded-l-[13px] backdrop-blur-[5px]"
              style={{ width: `${c}%`, opacity: look.blur, maskImage: veil, WebkitMaskImage: veil }}
            />
          )}
        </div>
      </div>
    </div>
  );
}
