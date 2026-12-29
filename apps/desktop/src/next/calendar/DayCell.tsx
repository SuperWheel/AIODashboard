import { memo, type CSSProperties } from "react";
import { Presence } from "../motion";
import { dayTitle } from "./dates";
import { LINE_ICON, numberLift, overflowsLine, specialLineWidth, visibleLines, workLevel } from "./layout";
import { coverColor, DEFAULT_EVENT_COLOR } from "../days/color";
import { KindIcon } from "../days/icons";
import { KIND_LABEL } from "../days/text";
import type { DayView } from "../days/types";
import type { CalendarDay } from "./types";

interface DayCellProps {
  day: string;
  info: CalendarDay | undefined;
  /** 没有就不给，免得每次都是新数组 */
  specials?: DayView[];
  /** 当天有几个系统日程。只传条数，日程重读后没变的格子不用重画 */
  systemEvents?: number;
  inMonth: boolean;
  isToday: boolean;
  selected: boolean;
  /** 单周视图里不是这一周的格子 */
  offWeek?: boolean;
  /** 整月展开时的行高，决定写几条 */
  fullRow?: number;
  /** 整月展开时一条的可用文字宽度 */
  lineWidth: number;
  onPick: (day: string, cell: HTMLElement) => void;
}

function describe(
  day: string, info: CalendarDay | undefined, specials: DayView[], systemEvents: number, isToday: boolean,
): string {
  const parts = [dayTitle(day)];
  if (isToday) parts.push("今天");
  if (info?.done) parts.push(`做完 ${info.done} 件`);
  if (info?.open) parts.push(`还有 ${info.open} 件没做`);
  if (info?.events) parts.push(`${info.events} 个日程`);
  if (systemEvents) parts.push(`${systemEvents} 个系统日程`);
  for (const s of specials) parts.push(`${KIND_LABEL[s.day.kind]}：${s.day.name}`);
  if (parts.length === (isToday ? 2 : 1)) parts.push("没有安排");
  return parts.join("，");
}

/** 还没做完、系统日程、特殊日，前两种一天各一个。 */
function Dots({ open, system, specials, onJade }: {
  open: boolean;
  system: boolean;
  specials: DayView[];
  onJade: boolean;
}) {
  if (!open && !system && !specials.length) return null;
  const tint = (color: string) => (onJade ? `color-mix(in srgb, ${color} 38%, #fff)` : color);
  return (
    <span className="cal-dots absolute flex items-center gap-[3px]">
      {open && (
        <span className="size-1 rounded-full" style={{ background: onJade ? "#fff" : "var(--nx-ink)" }} />
      )}
      {system && <span className="size-1 rounded-full" style={{ background: tint(DEFAULT_EVENT_COLOR) }} />}
      {specials.slice(0, 2).map(({ day: s }) => (
        <span
          key={s.id}
          className="size-[5px] rounded-full"
          style={{ background: tint(s.color) }}
        />
      ))}
    </span>
  );
}

export default memo(function DayCell({
  day, info, specials = [], systemEvents = 0, inMonth, isToday, selected, offWeek, fullRow, lineWidth, onPick,
}: DayCellProps) {
  const number = Number(day.slice(8));
  const strong = isToday || selected;
  const level = workLevel(info?.total ?? 0);
  const numberColor = selected
    ? "#fff"
    : level > 0 || strong
      ? "var(--nx-ink)"
      : inMonth ? "var(--nx-ink-2)" : "var(--nx-ink-done)";

  const lines = fullRow ? [
    ...specials.map(({ day: s }) => ({ id: s.id, label: s.name, kind: "special", color: s.color, special: s })),
    // 色块上是白字，自选的颜色太浅时压深一点
    ...(info?.entries ?? []).map((e) => ({ ...e, color: e.color && coverColor(e.color), special: undefined })),
  ] : [];
  const { shown, more } = visibleLines(lines.length, fullRow ?? 0);
  const open = (info?.open ?? 0) > 0;
  const system = systemEvents > 0;
  const lift = numberLift(open || system, specials.length > 0);
  const fullColor = selected ? "#fff" : inMonth || isToday ? "var(--nx-ink)" : "var(--nx-ink-done)";

  return (
    <button
      type="button"
      aria-label={describe(day, info, specials, systemEvents, isToday)}
      aria-current={isToday ? "date" : undefined}
      aria-pressed={selected}
      onClick={(e) => onPick(day, e.currentTarget)}
      data-press="icon"
      data-off-week={offWeek || undefined}
      className="relative block min-h-0 min-w-0 border-0 bg-transparent p-0"
    >
      <span aria-hidden="true" className={`absolute inset-0 flex justify-center ${inMonth || selected ? "" : "cal-neighbor"}`}>
        <span className="cal-badge relative isolate flex size-[38px] flex-none items-center justify-center rounded-[12px]">
          {level > 0 && (
            <span className={`cal-heat cal-lv-${level} absolute inset-0 -z-10 rounded-[inherit]`} />
          )}
          <Presence as="span" open={selected} preset="scale"
            className="cal-jade cal-lift absolute inset-0 -z-10 rounded-[inherit]" />
          {isToday && (
            <span className="cal-ring absolute inset-0 rounded-[inherit]"
              style={{ outline: "2px solid var(--aci)", outlineOffset: 2 }} />
          )}
          <span
            className={`cal-number nx-num text-[15px] leading-none ${strong ? "font-bold" : "font-semibold"}`}
            style={{
              color: selected ? "#fff" : undefined,
              "--cal-lift": `${lift}px`,
              "--cal-from": numberColor,
              "--cal-to": fullColor,
            } as CSSProperties}
          >
            {number}
          </span>
          <Dots open={open} system={system} specials={specials} onJade={selected} />
        </span>
        {(shown > 0 || more > 0) && (
          <span className="cal-lines absolute inset-x-0 flex flex-col gap-[2px]">
            {lines.slice(0, shown).map((line) => (
              <span
                key={line.id}
                className={`cal-line cal-line-${line.kind}`}
                style={line.color ? ({ "--c": line.color } as CSSProperties) : undefined}
              >
                {line.special && (
                  <span className="flex flex-none" style={{ color: line.special.color }}>
                    <KindIcon kind={line.special.kind} size={LINE_ICON.size} />
                  </span>
                )}
                <span
                  className={`cal-line-text ${
                    overflowsLine(line.label, line.special ? specialLineWidth(lineWidth) : lineWidth) ? "cal-line-fade" : ""
                  }`}
                >
                  {line.label}
                </span>
              </span>
            ))}
            {more > 0 && (
              <span className="nx-num block h-[17px] flex-none text-center text-[10px] font-bold leading-[17px] text-[var(--nx-ink-3)]">
                +{more}
              </span>
            )}
          </span>
        )}
      </span>
    </button>
  );
});
