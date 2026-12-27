import "./days.css";
import { tint } from "./color";
import { KindIcon } from "./icons";
import { rowText } from "./text";
import type { DayView } from "./types";

/** 日历当天清单里的一行：图标在勾选框那一格，和待办行同高，不能左滑也不能打勾。 */
export default function DayRow({ view, onOpen }: { view: DayView; onOpen?(id: string): void }) {
  const { title, sub, side } = rowText(view);
  return (
    <button
      type="button"
      data-press="row"
      data-phase={view.phase}
      className="nx-day-row box-border flex min-h-[66px] w-full items-center gap-[2px] rounded-[14px] py-[9px] pr-[14px] pl-[4px] text-left"
      style={tint(view)}
      onClick={() => onOpen?.(view.day.id)}
    >
      <span className="nx-day-icon flex size-[44px] flex-none items-center justify-center">
        <KindIcon kind={view.day.kind} size={24} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
        <span className="truncate text-[16px] leading-[1.35]">{title}</span>
        <span className="truncate text-[13px] leading-[1.3] text-[var(--nx-ink-3)]">{sub}</span>
      </span>
      <span className="nx-num nx-day-strong ml-[8px] flex-none text-[13px] leading-none font-bold">{side}</span>
    </button>
  );
}
