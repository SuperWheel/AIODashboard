import {
  createContext, memo, useContext, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { introCoverage, tintStops, VEIL, type VeilView } from "./veil";

const views = Object.keys(VEIL) as VeilView[];
const VeilHost = createContext<HTMLDivElement | null | undefined>(undefined);

/** 把玻璃送到页面上方，对话和弹窗的更新留在这层外面。 */
export function GlassScene({ background, children, themed = false }: {
  background: ReactNode;
  children: ReactNode;
  themed?: boolean;
}) {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  return (
    <>
      <div className={themed ? "as-scene nx" : "as-scene"}>
        {background}
        <div ref={setHost} />
      </div>
      <VeilHost.Provider value={host}>{children}</VeilHost.Provider>
    </>
  );
}

// 纵向渐变只需一条窄位图。保留屏幕的物理高度，横向拉伸不改变取色位置。
const Tint = memo(function Tint({ view, on }: { view: VeilView; on: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const stops = useMemo(() => tintStops(view), [view]);
  const fallback = stops.map(([at, color]) => `${color} ${at}%`).join(", ");
  useLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const paint = (height: number) => {
      if (!height || (canvas.height === height && canvas.dataset.ready)) return;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx || ctx.isContextLost?.()) {
        delete canvas.dataset.ready;
        return;
      }
      const gradient = ctx.createLinearGradient(0, 0, 0, height);
      for (const [position, color] of stops) gradient.addColorStop(position / 100, color);
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, canvas.width, height);
      canvas.dataset.ready = "true";
    };
    const observer = new ResizeObserver(([entry]) => {
      paint(entry.devicePixelContentBoxSize?.[0]?.blockSize ?? Math.round(entry.contentRect.height * devicePixelRatio));
    });
    const reset = () => { delete canvas.dataset.ready; };
    const redraw = () => paint(Math.round(parseFloat(getComputedStyle(canvas).height) * devicePixelRatio));
    observer.observe(canvas);
    canvas.addEventListener("contextlost", reset);
    canvas.addEventListener("contextrestored", redraw);
    redraw();
    return () => {
      observer.disconnect();
      canvas.removeEventListener("contextlost", reset);
      canvas.removeEventListener("contextrestored", redraw);
    };
  }, [stops]);
  return (
    <canvas
      ref={ref}
      width={32}
      className={`as-veil-tint as-veil-${VEIL[view].tint}`}
      data-on={on}
      style={{ "--as-tint": `linear-gradient(180deg, ${fallback})` } as CSSProperties}
    />
  );
});

/** 输入框往上的毛玻璃渐变。null 时淡出。 */
export const GlassVeil = memo(function GlassVeil({ view, introTop = 0 }: {
  view: VeilView | null;
  introTop?: number;
}) {
  const host = useContext(VeilHost);
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || view !== "intro") return;
    const measure = () => setHeight(el.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [host, view]);
  // 淡出时保持原来的范围
  const last = useRef<VeilView>("intro");
  const previous = useRef<VeilView | null>(null);
  const current = view ?? last.current;
  const stagger = (previous.current === "history" && view === "chat")
    || (previous.current === "chat" && view === "history");
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const opening = previous.current === null && view === "intro";
    last.current = current;
    previous.current = view;
    if (!opening) return;
    // 首帧内输入框还可能回报草稿和附件的高度。先按最终布局淡入，再允许平移。
    el.dataset.snap = "true";
    const frame = requestAnimationFrame(() => {
      void el.offsetHeight;
      delete el.dataset.snap;
    });
    return () => {
      cancelAnimationFrame(frame);
      delete el.dataset.snap;
    };
  }, [current, view, host]);
  const { light, medium, heavy } = VEIL[current];
  const coverage = current === "intro" ? introCoverage(introTop, height) : null;
  const veil = (
    <div
      ref={ref}
      aria-hidden="true"
      className="as-veil"
      data-open={view !== null}
      data-intro={current === "intro" || undefined}
      data-stagger={stagger || undefined}
      style={{
        "--as-l0": coverage ? `${coverage.light}px` : `${light[0]}%`,
        "--as-l1": `${light[1]}%`,
        "--as-m0": coverage ? `${coverage.medium}px` : `${medium[0]}%`,
        "--as-m1": `${medium[1]}%`,
        "--as-h0": coverage ? `${coverage.heavy}px` : `${heavy[0]}%`,
        "--as-h1": `${heavy[1]}%`,
      } as CSSProperties}
    >
      <div className="as-veil-light" />
      <div className="as-veil-medium" />
      <div className="as-veil-heavy">
        <div className="as-veil-tints">
          {views.map(key => <Tint key={key} view={key} on={current === key} />)}
        </div>
      </div>
    </div>
  );
  // 独立使用时原地画；有外壳就等宿主挂好，避免首次搬家。
  return host === undefined ? veil : host && createPortal(veil, host);
});
