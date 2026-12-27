import { Fragment, type MouseEvent } from "react";
import { addDays, weekdayIndex } from "../model/day";
import { HeatLegend } from "./Card";
import { weekdayName } from "./describe";
import { BANDS, relativeLevel } from "./heat";
import { SOFT_HEAT, legendColors } from "./heatColors";
import { WEEKDAYS } from "./periods";
import { DoneRows, Popover, PopoverTitle } from "./Popover";
import { KEEP_OPEN, type SelectProps } from "./selection";
import type { BandStat } from "./types";

/** 时段 × 星期：格子里不写数字，点一格弹出这个时段做完的事。 */
export function WeekHeat({
  from,
  today,
  bands,
  selected,
  onSelect,
}: SelectProps & { from: string; today: string; bands: BandStat[] }) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(from, i));
  const items = new Map(bands.map((b) => [`${b.day} ${b.band}`, b.items]));
  const max = Math.max(0, ...bands.map((b) => b.items.length));
  const active = selected && {
    day: selected.id.slice(0, 10),
    band: BANDS.find((b) => b.key === selected.id.slice(11))!,
    items: items.get(selected.id) ?? [],
  };

  const toggle = (e: MouseEvent<HTMLButtonElement>, id: string) => {
    if (selected?.id === id) return onSelect(null);
    const cell = e.currentTarget;
    onSelect({
      chart: "bands",
      id,
      x: cell.offsetLeft + cell.offsetWidth / 2,
      y: cell.offsetTop - 9,
      width: (cell.offsetParent as HTMLElement).offsetWidth,
    });
  };

  return (
    <>
      <div
        role="group"
        aria-label="每天各个时段完成的件数，颜色越深完成得越多"
        className="relative grid items-center gap-[5px]"
        style={{ gridTemplateColumns: "34px repeat(7, minmax(0, 1fr))" }}
      >
        {BANDS.map((band) => (
          <Fragment key={band.key}>
            <span className="text-[12px] leading-none text-[var(--nx-ink-3)]">{band.label}</span>
            {days.map((day) => {
              if (day > today) {
                return (
                  <span
                    key={day}
                    className="h-[30px] rounded-[9px] border border-dashed border-[rgb(20_24_33/0.14)]"
                  />
                );
              }
              const id = `${day} ${band.key}`;
              const count = items.get(id)?.length ?? 0;
              const open = selected?.id === id;
              return (
                <button
                  key={day}
                  type="button"
                  {...KEEP_OPEN}
                  aria-label={`${weekdayName(day)}${band.label}，完成 ${count} 件`}
                  aria-expanded={open}
                  onClick={(e) => toggle(e, id)}
                  className="h-[30px] rounded-[9px]"
                  style={{
                    background: SOFT_HEAT[relativeLevel(count, max)],
                    outline: open ? "2px solid var(--aci)" : undefined,
                    outlineOffset: open ? 1.5 : undefined,
                  }}
                />
              );
            })}
          </Fragment>
        ))}
        <span />
        {days.map((day) => (
          <span
            key={day}
            className={`nx-num pt-[2px] text-center text-[12px] leading-none ${
              day === today ? "font-bold text-[var(--aci)]" : "text-[var(--nx-ink-3)]"
            }`}
          >
            {day === today ? "今天" : WEEKDAYS[weekdayIndex(day)]}
          </span>
        ))}
        {selected && active && (
          <Popover
            label={`${weekdayName(active.day)}${active.band.label}完成的 ${active.items.length} 件`}
            at={selected}
            width={196}
            roomy
          >
            <PopoverTitle
              title={`${weekdayName(active.day)} · ${active.band.label}`}
              hint={active.band.hint}
              value={`${active.items.length} 件`}
            />
            <DoneRows items={active.items} tall />
          </Popover>
        )}
      </div>
      <HeatLegend colors={legendColors(SOFT_HEAT)} />
    </>
  );
}
