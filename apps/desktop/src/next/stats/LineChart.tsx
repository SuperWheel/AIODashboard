import { useId, useRef, type KeyboardEvent, type PointerEvent } from "react";
import { areaPath, nearestIndex, scaleY, slotX, smoothPath } from "./chart";
import type { LinePoint } from "./describe";
import { Popover, PopoverTitle } from "./Popover";
import { KEEP_OPEN, type SelectProps } from "./selection";

const VIEW_WIDTH = 312;
const GRID_LEFT = 26;
const GRID_RIGHT = 302;
const TOP = 18;
/** 基线以下留给横轴文字 */
const FOOT = 22;

/** 平滑折线加浅色面积。线上不写数字不打点，按住某处才弹小窗，可以左右滑着看。 */
export function LineChart({
  name,
  label,
  points,
  ticks,
  height = 150,
  inset = 10,
  average,
  unit = "",
  selected,
  onSelect,
}: SelectProps & {
  name: string;
  label: string;
  points: LinePoint[];
  ticks: number[];
  height?: number;
  /** 第一个和最后一个点离网格线两端多远 */
  inset?: number;
  average?: number;
  unit?: string;
}) {
  const gradient = useId();
  const wrap = useRef<HTMLDivElement>(null);
  const press = useRef<{ id: string; wasOpen: boolean } | null>(null);
  const bottom = height - FOOT;
  const xs = points.map((_, i) => slotX(i, points.length, GRID_LEFT + inset, GRID_RIGHT - inset));
  const known = points.flatMap((p, i) =>
    p.value === null
      ? []
      : [{ point: p, index: i, x: xs[i], y: scaleY(p.value, ticks, TOP, bottom) }],
  );
  const active = known.find((k) => k.point.key === selected?.id);

  const select = (k: (typeof known)[number]) => {
    const width = wrap.current?.offsetWidth ?? VIEW_WIDTH;
    const scale = width / VIEW_WIDTH;
    onSelect({ chart: name, id: k.point.key, x: k.x * scale, y: k.y * scale - 11, width });
  };
  const hit = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - box.left) / box.width) * VIEW_WIDTH;
    return known[nearestIndex(known.map((k) => k.x), x)];
  };
  const down = (e: PointerEvent<SVGSVGElement>) => {
    const target = hit(e);
    if (!target) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    press.current = { id: target.point.key, wasOpen: active === target };
    select(target);
  };
  const move = (e: PointerEvent<SVGSVGElement>) => {
    if (!press.current) return;
    const target = hit(e);
    if (target.point.key === selected?.id) return;
    press.current.wasOpen = false;
    select(target);
  };
  const up = () => {
    // 再点一次同一处就收起
    if (press.current?.wasOpen) onSelect(null);
    press.current = null;
  };
  const cancel = () => {
    // 手指其实是在上下滚动页面
    press.current = null;
    onSelect(null);
  };
  const key = (e: KeyboardEvent) => {
    const step = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    if (!step || known.length === 0) return;
    e.preventDefault();
    const from = active ? known.indexOf(active) : step > 0 ? -1 : known.length;
    select(known[Math.min(known.length - 1, Math.max(0, from + step))]);
  };

  return (
    <div ref={wrap} className="relative">
      <svg
        role="img"
        aria-label={label}
        tabIndex={0}
        {...KEEP_OPEN}
        viewBox={`0 0 ${VIEW_WIDTH} ${height}`}
        width="100%"
        className="block touch-pan-y overflow-visible select-none"
        // 手指点上去不要出现键盘用的焦点框
        onMouseDown={(e) => e.preventDefault()}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={cancel}
        onKeyDown={key}
      >
        <defs>
          <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--ac)" stopOpacity="0.26" />
            <stop offset="1" stopColor="var(--ac)" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {/* 透明底：空白处也能按到 */}
        <rect width={VIEW_WIDTH} height={height} fill="transparent" />
        {ticks.map((tick, i) => {
          const y = scaleY(tick, ticks, TOP, bottom);
          return (
            <g key={tick}>
              <line
                x1={GRID_LEFT}
                x2={GRID_RIGHT}
                y1={y}
                y2={y}
                stroke={i === 0 ? "rgb(20 24 33 / 0.16)" : "rgb(20 24 33 / 0.07)"}
              />
              <text
                className="nx-num"
                x={GRID_LEFT - 7}
                y={y + 3.5}
                textAnchor="end"
                fontSize="10"
                fill="var(--nx-ink-3)"
              >
                {tick}
                {unit}
              </text>
            </g>
          );
        })}
        {points.map(
          (p, i) =>
            p.tick !== null && (
              <text
                key={p.key}
                className="nx-num"
                x={xs[i]}
                y={height - 5}
                textAnchor="middle"
                fontSize="10"
                fontWeight={p.current ? 700 : 400}
                fill={p.current ? "var(--aci)" : "var(--nx-ink-3)"}
              >
                {p.tick}
              </text>
            ),
        )}
        <path d={areaPath(known, bottom)} fill={`url(#${gradient})`} />
        <path
          d={smoothPath(known)}
          fill="none"
          stroke="var(--ac)"
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {/* 只有一个点时连不成线，不画出来会像没有数据 */}
        {known.length === 1 && <circle cx={known[0].x} cy={known[0].y} r="2.5" fill="var(--ac)" />}
        {average !== undefined && average > 0 && (
          <line
            x1={GRID_LEFT}
            x2={GRID_RIGHT}
            y1={scaleY(average, ticks, TOP, bottom)}
            y2={scaleY(average, ticks, TOP, bottom)}
            stroke="rgb(20 24 33 / 0.38)"
            strokeWidth="1.2"
            strokeDasharray="4 4"
          />
        )}
        {active && (
          <g>
            <line
              x1={active.x}
              x2={active.x}
              y1={TOP - 6}
              y2={bottom}
              stroke="var(--aci)"
              strokeWidth="1.2"
              strokeDasharray="3 3"
              opacity="0.55"
            />
            <circle cx={active.x} cy={active.y} r="6" fill="#fff" />
            <circle cx={active.x} cy={active.y} r="4" fill="var(--aci)" />
          </g>
        )}
      </svg>
      {selected && active && (
        <Popover
          label={`${active.point.title}，${active.point.valueText}`}
          at={selected}
          width={160}
        >
          <PopoverTitle title={active.point.title} value={active.point.valueText} />
          {active.point.detail && (
            <span className="nx-num text-[12px] leading-[1.2] text-[var(--nx-ink-3)]">
              {active.point.detail}
            </span>
          )}
        </Popover>
      )}
    </div>
  );
}
