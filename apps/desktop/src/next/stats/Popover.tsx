import { useLayoutEffect, useRef } from "react";
import { Popup } from "../motion";
import { placePopover } from "./placement";
import { KEEP_OPEN_SELECTOR, type SelectProps } from "./selection";
import type { DoneItem } from "./types";

export function StatsTip({ selected, onSelect }: SelectProps) {
  const arrow = useRef<HTMLSpanElement>(null);
  const keep = useRef(false);
  const open = !!selected;

  // Popup 在 document 捕获阶段收起外部点击，格子和扇形要等 click 自己处理再次点按。
  useLayoutEffect(() => {
    if (!open) return;
    const capture = (event: Event) => {
      keep.current = event.type === "pointerdown" && event.target instanceof Element &&
        !!event.target.closest(KEEP_OPEN_SELECTOR);
    };
    const close = () => onSelect(null);
    window.addEventListener("pointerdown", capture, true);
    window.addEventListener("keydown", capture, true);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    window.addEventListener("orientationchange", close);
    return () => {
      window.removeEventListener("pointerdown", capture, true);
      window.removeEventListener("keydown", capture, true);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("orientationchange", close);
    };
  }, [open, onSelect]);

  // Popup 负责上下翻转，横向仍按图表边界收进来，尖角对准锚点。
  useLayoutEffect(() => {
    const tip = arrow.current?.parentElement;
    const root = tip?.parentElement;
    if (!selected || !arrow.current || !tip || !root) return;
    const { bounds, anchor } = selected;
    const rect = anchor instanceof HTMLElement ? anchor.getBoundingClientRect() : anchor;
    const left = root.getBoundingClientRect().left + parseFloat(tip.style.left);
    const x = rect.left + rect.width / 2;
    const pos = placePopover(x - bounds.left, tip.offsetWidth, bounds.width);
    tip.style.translate = `${bounds.left + pos.left - tip.offsetWidth / 2 - left}px 0`;
    arrow.current.style.translate = `${pos.arrow}px 0`;
  }, [selected]);

  return (
    <Popup
      open={open}
      onClose={() => {
        if (!keep.current) onSelect(null);
      }}
      variant="tip"
      role="dialog"
      zIndex={30}
      anchor={selected?.anchor}
      label={selected?.label ?? ""}
      className={`group flex flex-col px-[14px] pb-[9px] ${
        selected?.roomy ? "gap-[6px] rounded-[18px] pt-[12px]" : "gap-[5px] rounded-[16px] pt-[10px]"
      }`}
      style={{
        width: selected?.width,
        filter: "drop-shadow(0 12px 22px rgb(24 39 75 / 0.18))",
        background: "linear-gradient(180deg, rgb(255 255 255 / 0.97), rgb(255 255 255 / 0.93))",
        boxShadow: "inset 0 0 0 1px rgb(255 255 255 / 0.95)",
      }}
    >
      {selected?.content}
      <span
        ref={arrow}
        aria-hidden="true"
        className="absolute left-1/2 -ml-[6px] size-[12px] rotate-45 rounded-[3px] bg-white/95 group-data-[placement=top]:-bottom-[5px] group-data-[placement=bottom]:-top-[5px]"
      />
    </Popup>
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

/** 待办写几点做完的；日程写几点结束，全天的没有钟点。 */
function doneTime({ kind, completed_time }: DoneItem): string {
  if (kind !== "event") return completed_time;
  return completed_time ? `${completed_time} 结束` : "全天";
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
          note={doneTime(item)}
        />
      ))}
      <PopoverMore count={items.length - 3} indent />
    </>
  );
}
