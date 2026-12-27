import { useLayoutEffect, useRef, type CSSProperties } from "react";
import { coverTint } from "./color";
import "./days.css";
import { Close, KindIcon, Pencil } from "./icons";
import { cardText, KIND_LABEL } from "./text";
import type { DayView } from "./types";

type Shape = "dot" | "ring" | "bar" | "icon";

/** 封面右上散落的小纸屑：形状、左 %、上 %、大小 px、不透明度、旋转角度。位置取自画板。 */
const CONFETTI: [Shape, number, number, number, number, number][] = [
  ["dot", 58, 9, 7, 0.9, 0],
  ["ring", 71, 17, 12, 0.75, 0],
  ["icon", 86, 8, 16, 0.85, 18],
  ["dot", 93, 24, 6, 0.8, 0],
  ["bar", 64, 30, 14, 0.7, -32],
  ["ring", 80, 34, 9, 0.6, 0],
  ["dot", 49, 21, 5, 0.7, 0],
  ["icon", 90, 43, 13, 0.6, -14],
  ["dot", 74, 48, 6, 0.75, 0],
  ["bar", 42, 8, 12, 0.55, 24],
  ["bar", 96, 58, 10, 0.5, 40],
  ["dot", 60, 46, 4, 0.6, 0],
  ["dot", 83, 20, 4, 0.9, 0],
];

const SHAPE_CLASS: Record<Shape, string> = {
  dot: "rounded-full bg-white",
  ring: "box-border rounded-full border-2 border-white",
  bar: "rounded-[2px] bg-white",
  icon: "flex",
};

/** 贺卡式详情，盖住整个手机屏（父元素要是 relative 且整屏大小）。 */
export default function DayCardDialog({ view, onClose, onEdit }: {
  view: DayView;
  onClose(): void;
  onEdit(): void;
}) {
  const panel = useRef<HTMLElement>(null);
  const pressedScrim = useRef(false);
  const { kind, name, note } = view.day;
  const { big, unit, word, line, facts } = cardText(view);

  useLayoutEffect(() => {
    const previous = document.activeElement;
    panel.current?.focus({ preventScroll: true });
    return () => {
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
    };
  }, []);

  useLayoutEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const dialog = panel.current;
      if (!dialog) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      } else if (event.key === "Tab") {
        event.preventDefault();
        const controls = Array.from(dialog.querySelectorAll("button"));
        const at = controls.indexOf(document.activeElement as HTMLButtonElement);
        const step = event.shiftKey ? -1 : 1;
        controls[at < 0 ? 0 : (at + step + controls.length) % controls.length]?.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  return (
    <div
      className="nx-scrim absolute inset-0 z-40 flex items-center justify-center p-[26px]"
      style={coverTint(view)}
      onPointerDown={(e) => {
        pressedScrim.current = e.target === e.currentTarget && e.button === 0;
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && pressedScrim.current) onClose();
        pressedScrim.current = false;
      }}
    >
      <div className="relative flex max-h-full min-w-0 flex-1 flex-col">
        <div aria-hidden="true" className="nx-day-lining absolute inset-[12px_4px_-9px] rounded-[30px]" />
        <section
          ref={panel}
          role="dialog"
          aria-modal="true"
          aria-label={`${KIND_LABEL[kind]}：${name}`}
          tabIndex={-1}
          className="relative flex min-h-0 flex-col overflow-hidden rounded-[30px] bg-white shadow-[0_26px_60px_rgb(24_39_75/0.2),0_2px_6px_rgb(24_39_75/0.08)]"
          style={{ outline: "none" }}
        >
          <div className="nx-day-cover relative box-border flex h-[292px] flex-none flex-col overflow-hidden px-[20px] pt-[18px] pb-[22px]">
            <span aria-hidden="true" className="absolute right-[-38px] bottom-[-46px] flex rotate-[-14deg] text-white/15">
              <KindIcon kind={kind} size={224} />
            </span>
            <div aria-hidden="true" className="absolute inset-0">
              {CONFETTI.map(([shape, left, top, size, opacity, angle], i) => {
                const style: CSSProperties = {
                  left: `${left}%`, top: `${top}%`, opacity, transform: `rotate(${angle}deg)`,
                };
                if (shape !== "icon") Object.assign(style, { width: size, height: shape === "bar" ? 4 : size });
                return (
                  <span key={i} className={`absolute ${SHAPE_CLASS[shape]}`} style={style}>
                    {shape === "icon" && <KindIcon kind={kind} size={size} />}
                  </span>
                );
              })}
            </div>
            <span aria-hidden="true" className="pointer-events-none absolute inset-[9px] rounded-[22px] border border-white/36" />
            <div className="relative flex items-center justify-between">
              <span className="nx-day-cover-chip box-border inline-flex h-[32px] items-center gap-[6px] rounded-[16px] pr-[12px] pl-[9px] text-[13px] leading-none font-semibold">
                <KindIcon kind={kind} size={16} />
                {KIND_LABEL[kind]}
              </span>
              <button
                type="button"
                aria-label="关闭"
                className="nx-day-cover-chip box-border flex size-[44px] flex-none items-center justify-center rounded-full p-0"
                onClick={onClose}
              >
                <Close size={18} />
              </button>
            </div>
            <span className="flex-1" />
            <div className="relative flex flex-col gap-[10px] pl-[4px]">
              <h2 className="nx-day-serif m-0 line-clamp-2 text-[22px] leading-[1.2] font-bold tracking-[1px]">{name}</h2>
              <div className="flex items-baseline gap-[8px]">
                <span
                  className={`nx-num font-extrabold whitespace-nowrap ${word ? "text-[64px] leading-[1.18]" : "text-[88px] leading-[0.86]"} tracking-[-2px]`}
                >
                  {big}
                </span>
                {unit && <span className="nx-day-serif text-[24px] leading-none font-bold whitespace-nowrap">{unit}</span>}
              </div>
              <p className="nx-num m-0 mt-[4px] text-[15px] leading-[1.2] font-semibold">{line}</p>
            </div>
          </div>

          <div className="nx-scroll relative flex min-h-0 flex-col gap-[16px] overflow-y-auto overscroll-contain p-[20px]">
            <span
              aria-hidden="true"
              className="absolute inset-x-0 top-0 h-[14px] bg-linear-to-b from-[rgb(20_24_33/0.09)] to-[rgb(20_24_33/0)]"
            />
            <dl className="m-0 flex flex-none gap-[14px]">
              {facts.map(({ label, value }, i) => (
                <div
                  key={label}
                  className={`flex min-w-0 flex-1 flex-col gap-[6px] ${i > 0 ? "border-l border-[rgb(20_24_33/0.08)] pl-[14px]" : ""}`}
                >
                  <dt className="text-[12px] leading-none text-[var(--nx-ink-3)]">{label}</dt>
                  <dd className="nx-num m-0 text-[15px] leading-none font-bold whitespace-nowrap">{value}</dd>
                </div>
              ))}
            </dl>
            {note?.trim() && (
              <p
                className="nx-day-serif relative m-0 flex-none rounded-[18px] py-[13px] pr-[16px] pl-[38px] text-[16px] leading-[1.6] whitespace-pre-wrap text-[#2b303b] [overflow-wrap:anywhere]"
                style={{ background: "color-mix(in srgb, var(--day) 9%, #fff)" }}
              >
                <span aria-hidden="true" className="nx-day-icon absolute top-[4px] left-[13px] text-[34px] leading-[1.2]">“</span>
                {note.trim()}
              </p>
            )}
            <button
              type="button"
              className="flex h-[46px] flex-none items-center justify-center gap-[6px] rounded-[23px] bg-[#eef1f4] text-[15px] font-semibold"
              onClick={onEdit}
            >
              <Pencil size={16} />
              编辑
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
