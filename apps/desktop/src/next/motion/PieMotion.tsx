import {
  Children, createContext, useContext, useId, useLayoutEffect, useRef, type ComponentPropsWithoutRef,
} from "react";
import { animateTo } from "./animate";
import { useReducedMotion } from "./MotionRoot";
import { sliceOffset, slicePath } from "./stats";
import { DURATION, EASE } from "./tokens";
import { useReveal, type RevealOptions } from "./useInViewOnce";
import { useSpringValue } from "./useSpring";
import "./stats.css";

const PIE_MS = 650;
// 蒙版外缘覆盖画布的半条对角线。
const MASK_RADIUS = Math.SQRT1_2 / 2;
const Revealing = createContext(false);

export type PieRevealProps = ComponentPropsWithoutRef<"g"> & RevealOptions & { size: number };

/** 在正方形 SVG 内顺时针展开，例如 <PieReveal size={132} inView>{slices}</PieReveal>。 */
export function PieReveal({ size, playKey, inView, children, ...props }: PieRevealProps) {
  const id = "mo-pie-" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const group = useRef<SVGGElement>(null);
  const circle = useRef<SVGCircleElement>(null);
  const { hidden, revealing } = useReveal(group, { playKey, inView }, Children.toArray(children).length > 0,
    () => animateTo(circle.current!, [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }],
      { duration: PIE_MS, easing: EASE.inOut }));
  const center = size / 2;

  return (
    <g {...props} ref={group}>
      <defs>
        <mask id={id} maskUnits="userSpaceOnUse" x={-center} y={-center} width={2 * size} height={2 * size}>
          <circle ref={circle} cx={center} cy={center} r={size * MASK_RADIUS} pathLength={1} stroke="white"
            strokeWidth={size * 2 * MASK_RADIUS} strokeDasharray="1 1" fill="none"
            transform={`rotate(-90 ${center} ${center})`} />
        </mask>
      </defs>
      <g visibility={hidden ? "hidden" : undefined} mask={revealing && !hidden ? `url(#${id})` : undefined}
        pointerEvents={revealing ? "none" : undefined}>
        <Revealing.Provider value={revealing}>{children}</Revealing.Provider>
      </g>
    </g>
  );
}

export type PieSliceProps = Omit<ComponentPropsWithoutRef<"path">, "d" | "onSelect" | "cx" | "cy"> & {
  startAngle: number; endAngle: number; radius: number; cx: number; cy: number;
  active: boolean; fill: string; onSelect(): void; label: string; gap?: number;
};

/** 从 12 点起按度数绘制，例如 <PieSlice startAngle={0} endAngle={90} radius={63} cx={66} cy={66} active={selected} fill="blue" label="学习" onSelect={select} />。 */
export function PieSlice({
  startAngle, endAngle, radius, cx, cy, active, fill, onSelect, label, gap = 2,
  className = "", style, onClick, onKeyDown, tabIndex = 0, ...props
}: PieSliceProps) {
  const reduced = useReducedMotion();
  const revealing = useContext(Revealing);
  const path = useRef<SVGPathElement>(null);
  const target = sliceOffset(startAngle, endAngle, active ? 6 : 0);
  const offset = useRef(target);
  // 直接改圆心，静止后不占用调用方的 transform。
  const draw = () => slicePath(startAngle, endAngle, radius, cx + offset.current.x, cy + offset.current.y);
  const horizontal = useSpringValue(target.x, x => {
    offset.current.x = x;
    path.current?.setAttribute("d", draw());
  });
  const vertical = useSpringValue(target.y, y => {
    offset.current.y = y;
    path.current?.setAttribute("d", draw());
  });
  useLayoutEffect(() => {
    horizontal.to(target.x);
    vertical.to(target.y);
  }, [horizontal, vertical, target.x, target.y]);

  const d = draw();
  if (!d) return null;
  return (
    <path role="button" aria-label={label} aria-pressed={active} tabIndex={revealing ? -1 : tabIndex}
      data-press="none" data-reduced={reduced}
      stroke="white" strokeWidth={gap} strokeLinejoin="round" {...props} ref={path} d={d} fill={fill}
      aria-hidden={revealing || props["aria-hidden"]}
      className={"mo-pie-slice " + className}
      style={{ transitionDuration: (reduced ? 0 : DURATION.fast) + "ms", ...style }}
      onClick={event => {
        onClick?.(event);
        if (!event.defaultPrevented && !revealing) onSelect();
      }}
      onKeyDown={event => {
        onKeyDown?.(event);
        if (event.defaultPrevented || (event.key !== "Enter" && event.key !== " ")) return;
        event.preventDefault();
        if (!event.repeat && !revealing) onSelect();
      }} />
  );
}
