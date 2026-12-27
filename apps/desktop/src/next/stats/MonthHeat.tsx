import type { MouseEvent } from "react";
import { heatLevel } from "../model/heatmap";
import { StaggerCells } from "../motion";
import { usePlayKey } from "./playback";
import { HeatLegend } from "./Card";
import { daySelection } from "./DayPopover";
import { calendarCells } from "./heat";
import { SOFT_HEAT, legendColors } from "./heatColors";
import { WEEKDAYS, weekdayOrder, type WeekStart } from "./periods";
import { KEEP_OPEN, type SelectProps } from "./selection";
import type { DayStat, DoneItem, StatsPeriod } from "./types";

/** 日历样子的热力图：格子里不写字，今天是一个小点，还没到的日子是虚线框。 */
export function MonthHeat({
  period,
  today,
  days,
  weekStart,
  loadDay,
  selected,
  onSelect,
}: SelectProps & {
  period: StatsPeriod;
  today: string;
  days: DayStat[];
  weekStart: WeekStart;
  loadDay: (day: string) => Promise<DoneItem[]>;
}) {
  const playKey = usePlayKey();
  const counts = new Map(days.map((d) => [d.day, d.done_count]));
  const hasToday = period.from <= today && today <= period.to;

  const toggle = (e: MouseEvent<HTMLButtonElement>, day: string) => {
    if (selected?.id === day) return onSelect(null);
    const cell = e.currentTarget;
    const bounds = cell.parentElement!.getBoundingClientRect();
    onSelect(daySelection("month", cell, bounds, day, counts.get(day) ?? 0, loadDay));
  };

  return (
    <>
      <StaggerCells
        playKey={playKey}
        order="diagonal"
        columns={7}
        inView
        role="group"
        aria-label="每天完成的件数，颜色越深完成得越多"
        className="relative grid grid-cols-7 gap-[5px]"
      >
        {weekdayOrder(weekStart).map((i) => (
          <span
            key={i}
            className="pb-[2px] text-center text-[12px] leading-none text-[var(--nx-ink-3)]"
          >
            {WEEKDAYS[i]}
          </span>
        ))}
        {calendarCells(period.from, period.to, weekStart).map((day, i) => {
          if (!day) return <span key={i} />;
          if (day > today) {
            return (
              <span
                key={day}
                className="h-[34px] rounded-[10px] border border-dashed border-[rgb(20_24_33/0.14)]"
              />
            );
          }
          const count = counts.get(day) ?? 0;
          const open = selected?.id === day;
          return (
            <button
              key={day}
              type="button"
              {...KEEP_OPEN}
              aria-label={`${Number(day.slice(5, 7))}月${Number(day.slice(8, 10))}日，${day === today ? "今天，" : ""}完成 ${count} 件`}
              aria-expanded={open}
              onClick={(e) => toggle(e, day)}
              className="flex h-[34px] items-center justify-center rounded-[10px]"
              style={{
                background: SOFT_HEAT[heatLevel(count)],
                outline: open ? "2px solid var(--aci)" : undefined,
                outlineOffset: open ? 1.5 : undefined,
              }}
            >
              {day === today && (
                <span aria-hidden="true" className="size-[6px] rounded-full bg-[var(--aci)]" />
              )}
            </button>
          );
        })}
      </StaggerCells>
      <div className="flex items-center gap-[6px] text-[11px] leading-none text-[var(--nx-ink-3)]">
        {hasToday && (
          <span aria-hidden="true" className="size-[6px] rounded-full bg-[var(--aci)]" />
        )}
        <span className="flex-1">{hasToday && "今天"}</span>
        <HeatLegend colors={legendColors(SOFT_HEAT)} />
      </div>
    </>
  );
}
