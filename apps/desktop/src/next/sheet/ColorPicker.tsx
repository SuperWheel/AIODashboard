import { useRef, useState } from "react";
import { hexToHsv, hsvToHex, normalizeHex, type Hsv } from "./color";
import { DAY_COLORS } from "./days";
import { useDragRatio } from "./ui";

const THUMB =
  "pointer-events-none absolute -mt-[11px] -ml-[11px] box-border size-[22px] rounded-full border-[3px] border-white shadow-[0_2px_6px_rgb(16_24_40/0.28)]";

/** 六个预设加一个色盘。 */
export function ColorDots({
  value, picking, onPick, onTogglePalette,
}: {
  value: string;
  picking: boolean;
  onPick(color: string): void;
  onTogglePalette(): void;
}) {
  const custom = picking || !DAY_COLORS.some((c) => c.value === value);
  const cell = "flex h-[44px] w-[36px] flex-none items-center justify-center";
  const ring = `0 0 0 2px #fff, 0 0 0 4px ${value}`;
  return (
    <div role="group" aria-label="颜色" className="flex flex-none">
      {DAY_COLORS.map((color) => {
        const on = !custom && color.value === value;
        return (
          <button key={color.value} type="button" data-press="icon" aria-label={color.name} aria-pressed={on} onClick={() => onPick(color.value)} className={cell}>
            <span className="size-[24px] rounded-full" style={{ background: color.value, boxShadow: on ? ring : undefined }} />
          </button>
        );
      })}
      <button type="button" data-press="icon" aria-label="色盘：自己调颜色" aria-pressed={custom} aria-expanded={picking} onClick={onTogglePalette} className={cell}>
        <span
          className="flex size-[24px] items-center justify-center rounded-full"
          style={{
            background:
              "conic-gradient(from 0deg, #E2574C, #E0A23B, #8DBB4A, #2FA98C, #4C97D8, #7A5BD0, #C4588F, #E2574C)",
            boxShadow: custom ? ring : undefined,
          }}
        >
          <span
            className="size-[12px] rounded-full"
            style={custom ? { background: value, boxShadow: "0 0 0 1.5px #fff" } : { background: "#fff" }}
          />
        </span>
      </button>
    </div>
  );
}

/** 深浅和鲜艳度方块、色相条、色值。 */
export function ColorPalette({
  value, onChange, onUsePreset,
}: {
  value: string;
  onChange(color: string): void;
  onUsePreset(): void;
}) {
  // 灰色和黑色换算不回色相，所以色相、鲜艳度自己记着，只在外面改了颜色时重算
  const [hsv, setHsv] = useState(() => hexToHsv(value));
  if (hsvToHex(hsv) !== value) setHsv(hexToHsv(value));
  const [typing, setTyping] = useState<string | null>(null);
  const square = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);

  const set = (part: Partial<Hsv>) => {
    const next = { ...hsv, ...part };
    setHsv(next);
    setTyping(null);
    onChange(hsvToHex(next));
  };
  const clamp = (n: number, max = 1) => Math.min(Math.max(n, 0), max);
  const onSquare = useDragRatio(square, (x, y) => set({ s: x, v: 1 - y }));
  const onBar = useDragRatio(bar, (x) => set({ h: x * 360 }));
  const arrows = (event: React.KeyboardEvent) => {
    const move = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key];
    if (move) event.preventDefault();
    return move;
  };

  return (
    <div className="flex flex-col gap-[14px] px-[18px] pt-[14px] pb-[16px]">
      <div
        ref={square}
        role="slider"
        data-no-drag
        aria-label="深浅和鲜艳度"
        aria-valuenow={Math.round(hsv.s * 100)}
        aria-valuetext={`鲜艳度 ${Math.round(hsv.s * 100)}%，亮度 ${Math.round(hsv.v * 100)}%`}
        tabIndex={0}
        {...onSquare}
        onKeyDown={(e) => {
          const move = arrows(e);
          if (move) set({ s: clamp(hsv.s + move[0] * 0.02), v: clamp(hsv.v + move[1] * 0.02) });
        }}
        className="relative h-[124px] cursor-crosshair touch-none rounded-[14px]"
        style={{
          background: `linear-gradient(to top, #000, rgb(0 0 0 / 0)), linear-gradient(to right, #fff, hsl(${hsv.h} 100% 50%))`,
        }}
      >
        <span className={THUMB} style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: value }} />
      </div>
      <div
        ref={bar}
        role="slider"
        data-no-drag
        aria-label="色相"
        aria-valuemin={0}
        aria-valuemax={360}
        aria-valuenow={Math.round(hsv.h)}
        tabIndex={0}
        {...onBar}
        onKeyDown={(e) => {
          const move = arrows(e);
          if (move) set({ h: clamp(hsv.h + (move[0] + move[1]) * 3, 360) });
        }}
        // 看上去 14 高，上下各多 10 的可按范围
        className="relative -my-[10px] touch-none py-[10px]"
      >
        <div
          className="h-[14px] rounded-[7px]"
          style={{
            background:
              "linear-gradient(to right, hsl(0 100% 50%), hsl(60 100% 50%), hsl(120 100% 50%), hsl(180 100% 50%), hsl(240 100% 50%), hsl(300 100% 50%), hsl(360 100% 50%))",
          }}
        />
        <span className={THUMB} style={{ left: `${hsv.h / 3.6}%`, top: "50%", background: `hsl(${hsv.h} 100% 50%)` }} />
      </div>
      <div className="flex items-center gap-[10px]">
        <span aria-hidden="true" className="size-[36px] flex-none rounded-[12px]" style={{ background: value }} />
        <span className="nxs-field flex h-[36px] min-w-0 flex-1 items-center rounded-[12px] bg-[#EEF1F4] px-[13px]">
          <input
            aria-label="色值"
            value={typing ?? value}
            maxLength={9}
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="done"
            onChange={(e) => {
              const text = e.target.value;
              setTyping(text);
              // 写满 6 位才生效；3 位的简写等离开输入框再认，免得打到一半就变色
              const hex = text.replace(/^\s*#/, "").trim().length === 6 ? normalizeHex(text) : null;
              if (hex) onChange(hex);
            }}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            onBlur={() => {
              const hex = typing === null ? null : normalizeHex(typing);
              if (hex) onChange(hex);
              setTyping(null);
            }}
            className="nx-num w-full min-w-0 bg-transparent text-[15px] font-semibold tracking-[0.3px]"
          />
        </span>
        <button
          type="button"
          onClick={onUsePreset}
          className="h-[36px] flex-none rounded-[18px] bg-[#EEF1F4] px-[14px] text-[14px] font-semibold"
        >
          用预设
        </button>
      </div>
    </div>
  );
}
