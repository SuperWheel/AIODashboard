import { tint } from "./color";
import { KindIcon } from "./icons";
import { figure, stripDate, viewLabel } from "./text";
import type { DayView } from "./types";

/** 总览横排里的小卡片。宽度由外面定（横排里 158px）。 */
export default function DayChip({ view, onOpen }: { view: DayView; onOpen?(): void }) {
  const { big, unit, word } = figure(view);
  return (
    <button
      type="button"
      data-press="card"
      aria-label={viewLabel(view)}
      data-phase={view.phase}
      className="nx-day box-border flex w-full min-w-0 flex-col gap-[9px] rounded-[22px] pt-[12px] pr-[14px] pb-[12px] pl-[13px] text-left"
      style={tint(view)}
      onClick={onOpen}
    >
      <span className="flex items-center gap-[7px]">
        <span className="nx-day-icon flex">
          <KindIcon kind={view.day.kind} size={22} />
        </span>
        <span className="min-w-0 flex-1 truncate text-[14px] leading-[1.2] font-semibold">{view.day.name}</span>
      </span>
      <span className="flex items-baseline gap-[4px] pl-px">
        <span
          className={`nx-num nx-day-big leading-[26px] font-extrabold tracking-[-0.4px] whitespace-nowrap ${word ? "text-[21px]" : "text-[26px]"}`}
        >
          {big}
        </span>
        <span className="min-w-0 flex-1 text-[12px] leading-none font-semibold whitespace-nowrap text-[var(--nx-ink-2)]">
          {unit}
        </span>
        <span className="nx-num flex-none text-[12px] leading-none text-[var(--nx-ink-3)]">{stripDate(view)}</span>
      </span>
    </button>
  );
}
