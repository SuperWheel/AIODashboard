import { useRef, type KeyboardEvent, type MouseEvent } from "react";
import { addDays, monthOf } from "../model/day";
import { heatLevel } from "../model/heatmap";
import { StaggerCells } from "../motion";
import { usePlayKey } from "./playback";
import { HeatLegend } from "./Card";
import { daySelection } from "./DayPopover";
import { monthBlocks, nearestCell } from "./heat";
import { DEEP_HEAT, DEEP_HEAT_FUTURE, legendColors } from "./heatColors";
import type { WeekStart } from "./periods";
import { KEEP_OPEN, type SelectProps } from "./selection";
import type { DayStat, DoneItem, StatsPeriod } from "./types";

const GAP = 2;

/** 十二个小月历。格子很小，点下去取离手指最近的一天。 */
export function YearHeat({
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
  const wrap = useRef<HTMLDivElement>(null);
  const counts = new Map(days.map((d) => [d.day, d.done_count]));

  const select = (grid: HTMLElement, cells: (string | null)[], index: number) => {
    const day = cells[index];
    const bounds = wrap.current;
    if (!day || day > today || !bounds) return;
    const cell = grid.children[index];
    if (cell instanceof HTMLElement) {
      onSelect(daySelection("year", cell, bounds.getBoundingClientRect(), day, counts.get(day) ?? 0, loadDay));
    }
  };
  const click = (e: MouseEvent<HTMLElement>, cells: (string | null)[]) => {
    const grid = e.currentTarget;
    const box = grid.getBoundingClientRect();
    const past = cells.map((day) => (day && day <= today ? day : null));
    const index = nearestCell(past, e.clientX - box.left, e.clientY - box.top, box.width, GAP);
    if (index < 0 || past[index] === selected?.id) return onSelect(null);
    select(grid, past, index);
  };
  const key = (e: KeyboardEvent<HTMLElement>, cells: (string | null)[]) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    const inside = selected && cells.includes(selected.id);
    const next = inside ? addDays(selected.id, step) : cells.find(Boolean);
    if (next) select(e.currentTarget, cells, cells.indexOf(next));
  };

  return (
    <>
      <div ref={wrap} className="relative grid grid-cols-4 gap-x-[12px] gap-y-[16px]">
        {monthBlocks(period.from, weekStart).map(({ month, cells }) => {
          const current = month === monthOf(today);
          const total = cells.reduce((sum, day) => sum + ((day && counts.get(day)) || 0), 0);
          return (
            <div key={month} className="flex flex-col gap-[6px]">
              <span
                className={`nx-num text-[12px] leading-none ${
                  current ? "font-bold text-[var(--aci)]" : "font-medium text-[var(--nx-ink-2)]"
                }`}
              >
                {Number(month.slice(5, 7))}月
              </span>
              <StaggerCells
                playKey={playKey}
                order="diagonal"
                columns={7}
                inView
                role="group"
                aria-label={`${Number(month.slice(5, 7))}月，完成 ${total} 件，用方向键看每一天`}
                tabIndex={0}
                {...KEEP_OPEN}
                // 手指点上去不要出现键盘用的焦点框
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => click(e, cells)}
                onKeyDown={(e) => key(e, cells)}
                className="grid cursor-pointer grid-cols-7"
                style={{ gap: GAP }}
              >
                {cells.map((day, i) => (
                  <span
                    key={day ?? i}
                    className={day ? "aspect-square rounded-[2.5px]" : undefined}
                    style={
                      day
                        ? {
                            background:
                              day > today
                                ? DEEP_HEAT_FUTURE
                                : DEEP_HEAT[heatLevel(counts.get(day) ?? 0)],
                            outline:
                              selected?.id === day ? "1.5px solid var(--aci)" : undefined,
                            outlineOffset: selected?.id === day ? 1 : undefined,
                          }
                        : undefined
                    }
                  />
                ))}
              </StaggerCells>
            </div>
          );
        })}
      </div>
      <HeatLegend colors={legendColors(DEEP_HEAT)} />
    </>
  );
}
