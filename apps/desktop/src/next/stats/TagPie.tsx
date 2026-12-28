import { useRef } from "react";
import { PieReveal, PieSlice } from "../motion";
import { StatNumber, usePlayback } from "./playback";
import { recentDay } from "./describe";
import { PIE, legendSlices, type Slice } from "./pie";
import { PopoverMore, PopoverRow, PopoverTitle } from "./Popover";
import { KEEP_OPEN, type SelectProps } from "./selection";
import type { StatsScope } from "./types";

/** 有多少标签画多少块，右边只列前五项；点一块，它往外移一点并弹小窗。 */
export function TagPie({
  slices,
  today,
  scope,
  selected,
  onSelect,
}: SelectProps & { slices: Slice[]; today: string; scope: StatsScope }) {
  const status = usePlayback();
  const svg = useRef<SVGSVGElement>(null);
  const active = selected && slices.find((s) => `tag:${s.key}` === selected.id);

  const toggle = (slice: Slice) => {
    if (active === slice) return onSelect(null);
    const bounds = svg.current?.parentElement?.getBoundingClientRect();
    const box = svg.current?.getBoundingClientRect();
    if (!bounds || !box) return;
    onSelect({
      chart: "tags",
      id: `tag:${slice.key}`,
      bounds,
      anchor: { left: box.left + slice.anchor.x, top: box.top + slice.anchor.y + 2, width: 0, height: 0 },
      label: `${slice.label}，完成 ${slice.count} 件`,
      width: 176,
      content: (
        <>
          <PopoverTitle title={slice.label} value={`${slice.count} 件`} dot={slice.color} />
          {slice.stat.recent.slice(0, 2).map((item) => (
            <PopoverRow
              key={item.id}
              title={item.title}
              note={recentDay(item.completed_day, today, scope)}
            />
          ))}
          <PopoverMore count={slice.count - Math.min(2, slice.stat.recent.length)} />
        </>
      ),
    });
  };

  const drawing = (
    <>
      {slices.map((slice) => (
        <PieSlice
          key={slice.key}
          label={`${slice.label}，${slice.count} 件，占 ${slice.percent}%`}
          aria-expanded={active === slice}
          {...KEEP_OPEN}
          startAngle={slice.startAngle}
          endAngle={slice.endAngle}
          radius={PIE.radius}
          cx={PIE.center}
          cy={PIE.center}
          gap={PIE.gap}
          fill={slice.color}
          active={active === slice}
          style={{ opacity: 1 }}
          onMouseDown={(e) => e.preventDefault()}
          onSelect={() => toggle(slice)}
        />
      ))}
    </>
  );
  return (
    <div className="relative flex items-center gap-[24px]">
      <svg
        ref={svg}
        role="group"
        aria-label="完成的待办按标签的分布"
        width="132"
        height="132"
        viewBox={`0 0 ${PIE.size} ${PIE.size}`}
        className="block flex-none overflow-visible"
      >
        {status === "play" ? (
          <PieReveal size={PIE.size}>{drawing}</PieReveal>
        ) : (
          <g visibility={status === "waiting" ? "hidden" : undefined}>{drawing}</g>
        )}
      </svg>
      <ul className="m-0 flex min-w-0 flex-1 list-none flex-col gap-[11px] p-0">
        {legendSlices(slices).map((slice) => (
          <li
            key={slice.key}
            className={`flex items-center gap-[8px] text-[14px] leading-[1.2] ${active === slice ? "font-bold" : ""}`}
          >
            <span
              aria-hidden="true"
              className="size-[10px] flex-none rounded-full"
              style={{ background: slice.color }}
            />
            <span className="min-w-0 flex-1 truncate">{slice.label}</span>
            <span className="nx-num flex-none font-bold">
              <StatNumber value={slice.percent} />
              <span className="ml-px text-[11px] font-semibold text-[var(--nx-ink-2)]">%</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
