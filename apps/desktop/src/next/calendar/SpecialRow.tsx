import { distanceLabel, dayTitle } from "./dates";
import { SpecialIcon } from "./icons";
import type { CalendarSpecial } from "./types";

export const KIND_NAME = { birthday: "生日", anniversary: "纪念日", countdown: "倒数日" };

/** 清单里特殊日那一行：图标占勾选框那一格，名称和待办标题左对齐。 */
export default function SpecialRow({
  special, today, withDate, onOpen,
}: {
  special: CalendarSpecial;
  today: string;
  /** 「接下来」里要写出是哪天 */
  withDate?: boolean;
  onOpen?: (id: string) => void;
}) {
  const detail = withDate ? dayTitle(special.day) : special.detail;
  const body = (
    <>
      <span className="flex size-11 flex-none items-center justify-center">
        <SpecialIcon kind={special.kind} size={24} color={special.color} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
        <span className="truncate text-[16px] leading-[1.35]">{special.title}</span>
        <span className="truncate text-[13px] leading-[1.3] text-[var(--nx-ink-3)]">
          {detail ? `${KIND_NAME[special.kind]} · ${detail}` : KIND_NAME[special.kind]}
        </span>
      </span>
      <span
        className="nx-num ml-2 flex-none text-[13px] font-bold leading-none"
        style={{ color: `color-mix(in srgb, ${special.color} 74%, #141821)` }}
      >
        {distanceLabel(today, special.day)}
      </span>
    </>
  );
  const look = "box-border flex min-h-[66px] w-full items-center gap-[2px] rounded-[14px] border-0 bg-white py-[9px] pl-1 pr-[14px] text-left shadow-[inset_0_0_0_1px_var(--nx-line)]";
  return onOpen
    ? <button type="button" className={look} onClick={() => onOpen(special.id)}>{body}</button>
    : <div className={look}>{body}</div>;
}
