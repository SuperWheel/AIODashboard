import { useRef } from "react";
import { recentDay } from "./describe";
import { legendSlices, type Slice } from "./pie";
import { Popover, PopoverMore, PopoverRow, PopoverTitle } from "./Popover";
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
  const wrap = useRef<HTMLDivElement>(null);
  const active = selected && slices.find((s) => `tag:${s.key}` === selected.id);

  const toggle = (slice: Slice) => {
    if (active === slice) return onSelect(null);
    onSelect({
      chart: "tags",
      id: `tag:${slice.key}`,
      x: slice.anchor.x,
      y: slice.anchor.y - 6,
      width: wrap.current?.offsetWidth ?? 312,
    });
  };

  return (
    <div ref={wrap} className="relative flex items-center gap-[24px]">
      <svg
        role="group"
        aria-label="完成的待办按标签的分布"
        width="132"
        height="132"
        viewBox="0 0 132 132"
        className="block flex-none overflow-visible"
      >
        {slices.map((slice) => (
          <path
            key={slice.key}
            role="button"
            tabIndex={0}
            aria-label={`${slice.label}，${slice.count} 件，占 ${slice.percent}%`}
            aria-expanded={active === slice}
            {...KEEP_OPEN}
            d={slice.path}
            fill={slice.color}
            stroke="#fff"
            strokeWidth="2"
            strokeLinejoin="round"
            className="cursor-pointer transition-transform duration-150"
            style={{
              transform: active === slice ? `translate(${slice.lift.x}px, ${slice.lift.y}px)` : "none",
            }}
            // 手指点上去不要出现键盘用的焦点框
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => toggle(slice)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" && e.key !== " ") return;
              e.preventDefault();
              toggle(slice);
            }}
          />
        ))}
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
              {slice.percent}
              <span className="ml-px text-[11px] font-semibold text-[var(--nx-ink-2)]">%</span>
            </span>
          </li>
        ))}
      </ul>
      {selected && active && (
        <Popover label={`${active.label}，完成 ${active.count} 件`} at={selected} width={176}>
          <PopoverTitle title={active.label} value={`${active.count} 件`} dot={active.color} />
          {active.stat.recent.slice(0, 2).map((item) => (
            <PopoverRow
              key={item.id}
              title={item.title}
              note={recentDay(item.completed_day, today, scope)}
            />
          ))}
          <PopoverMore count={active.count - Math.min(2, active.stat.recent.length)} />
        </Popover>
      )}
    </div>
  );
}
