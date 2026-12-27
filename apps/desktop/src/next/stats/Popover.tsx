import type { ReactNode } from "react";
import { clockTime } from "./describe";
import { placePopover } from "./placement";
import { KEEP_OPEN, type Selection } from "./selection";
import type { DoneItem } from "./types";

/** 图表上弹出的小窗，尖角朝下指着选中的位置。 */
export function Popover({
  label,
  at,
  width,
  roomy = false,
  children,
}: {
  label: string;
  at: Selection;
  width: number;
  roomy?: boolean;
  children: ReactNode;
}) {
  const { left, arrow } = placePopover(at.x, width, at.width);
  return (
    <div
      role="dialog"
      aria-label={label}
      {...KEEP_OPEN}
      className="absolute z-[3] -translate-y-full transition-opacity duration-150 starting:opacity-0"
      style={{
        left,
        top: at.y,
        width,
        marginLeft: -width / 2,
        filter: "drop-shadow(0 12px 22px rgb(24 39 75 / 0.18))",
      }}
    >
      <div
        className={
          roomy
            ? "flex flex-col gap-[6px] rounded-[18px] px-[14px] pt-[12px] pb-[9px]"
            : "flex flex-col gap-[5px] rounded-[16px] px-[14px] pt-[10px] pb-[9px]"
        }
        style={{
          background: "linear-gradient(180deg, rgb(255 255 255 / 0.97), rgb(255 255 255 / 0.93))",
          boxShadow: "inset 0 0 0 1px rgb(255 255 255 / 0.95)",
        }}
      >
        {children}
      </div>
      <span
        aria-hidden="true"
        className="absolute bottom-[-5px] left-1/2 -ml-[6px] size-[12px] rotate-45 rounded-[3px] bg-white/95"
        style={{ translate: `${arrow}px 0` }}
      />
    </div>
  );
}

export function PopoverTitle({
  title,
  hint,
  value,
  dot,
  date = false,
}: {
  title: string;
  hint?: string;
  value: string;
  dot?: string;
  /** 标题是 12/24 这样的日期 */
  date?: boolean;
}) {
  return (
    <div className={`flex gap-[6px] ${dot ? "items-center" : "items-baseline"}`}>
      {dot && (
        <span
          aria-hidden="true"
          className="mr-px size-[9px] flex-none rounded-full"
          style={{ background: dot }}
        />
      )}
      <span
        className={`text-[14px] leading-[1.2] font-bold ${date ? "nx-num" : ""} ${hint ? "flex-none" : "flex-1"}`}
      >
        {title}
      </span>
      {hint && (
        <span
          className={`flex-1 leading-[1.2] text-[var(--nx-ink-3)] ${date ? "text-[12px]" : "nx-num text-[11px]"}`}
        >
          {hint}
        </span>
      )}
      <span className="nx-num flex-none text-[13px] leading-[1.2] font-bold text-[var(--aci)]">
        {value}
      </span>
    </div>
  );
}

export function PopoverRow({
  title,
  note,
  dot = false,
  tall = false,
}: {
  title: string;
  note: string;
  dot?: boolean;
  tall?: boolean;
}) {
  return (
    <div
      className={`flex items-center gap-[8px] text-[13px] leading-[1.2] ${tall ? "min-h-[22px]" : "min-h-[20px]"}`}
    >
      {dot && (
        <span aria-hidden="true" className="size-[6px] flex-none rounded-full bg-[var(--ac)]" />
      )}
      <span className="min-w-0 flex-1 truncate">{title}</span>
      <span className="nx-num flex-none text-[var(--nx-ink-3)]">{note}</span>
    </div>
  );
}

export function PopoverMore({ count, indent = false }: { count: number; indent?: boolean }) {
  if (count <= 0) return null;
  return (
    <span
      className={`text-[12px] leading-[1.2] text-[var(--nx-ink-3)] ${indent ? "pl-[14px]" : ""}`}
    >
      还有 {count} 件
    </span>
  );
}

/** 最多列三件，其余写「还有 N 件」。 */
export function DoneRows({ items, tall }: { items: DoneItem[]; tall?: boolean }) {
  return (
    <>
      {items.slice(0, 3).map((item) => (
        <PopoverRow
          key={item.id}
          dot
          tall={tall}
          title={item.title}
          note={clockTime(item.completed_at)}
        />
      ))}
      <PopoverMore count={items.length - 3} indent />
    </>
  );
}
