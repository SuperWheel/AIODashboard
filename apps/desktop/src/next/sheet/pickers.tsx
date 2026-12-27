import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronTurn, SwapView, useReducedMotion } from "../motion";
import { weekdayIndex } from "../model/day";
import { clampedDay, dayParts, daysInMonth, monthCells, shiftMonth } from "./dates";
import { DownIcon, NextIcon, PrevIcon } from "./icons";

const ITEM = 42;
const mod = (i: number, n: number) => ((i % n) + n) % n;
const pad = (n: number) => String(n).padStart(2, "0");

/**
 * 一列滚轮。用浏览器自己的滚动加吸附，手感和惯性交给系统；loop 时首尾相接。
 * value 为 null 表示还没选，停在 fallback 上但不高亮，点一下或滚一下才算选。
 */
export function Wheel({
  label, options, value, fallback, loop, onChange,
}: {
  label: string;
  options: number[];
  value: number | null;
  fallback: number;
  loop?: boolean;
  onChange(value: number): void;
}) {
  const reduced = useReducedMotion();
  const n = options.length;
  const copies = loop ? 9 : 1;
  const wanted = Math.max(options.indexOf(value ?? fallback), 0);
  const list = useRef<HTMLDivElement>(null);
  const settle = useRef<ReturnType<typeof setTimeout>>();
  const [at, setAt] = useState(Math.floor(copies / 2) * n + wanted);
  const atRef = useRef(at);

  const jump = (i: number) => {
    atRef.current = i;
    setAt(i);
    if (list.current) list.current.scrollTop = i * ITEM;
  };

  // 外面改了取值（或月份换了、天数变了）时，移到最近的那一格
  useLayoutEffect(() => {
    const now = atRef.current;
    if (options[mod(now, n)] === options[wanted] && now < n * copies) {
      if (list.current && Math.round(list.current.scrollTop / ITEM) !== now) list.current.scrollTop = now * ITEM;
      return;
    }
    const base = Math.min(Math.floor(now / n), copies - 1);
    jump(base * n + wanted);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, n]);
  useEffect(() => () => clearTimeout(settle.current), []);

  const onScroll = () => {
    const i = Math.min(Math.max(Math.round(list.current!.scrollTop / ITEM), 0), n * copies - 1);
    if (i !== atRef.current) {
      atRef.current = i;
      setAt(i);
      onChange(options[mod(i, n)]);
    }
    if (!loop) return;
    // 停下来之后悄悄挪回中间那一份，两头就永远滚不到底
    clearTimeout(settle.current);
    settle.current = setTimeout(() => {
      const middle = Math.floor(copies / 2) * n + mod(atRef.current, n);
      if (Math.abs(atRef.current - middle) >= n) jump(middle);
    }, 160);
  };

  const step = (i: number) => {
    if (i < 0 || i >= n * copies) return;
    if (i === atRef.current) {
      if (value === null) onChange(options[mod(i, n)]);
    } else list.current?.scrollTo({ top: i * ITEM, behavior: reduced ? "instant" : "smooth" });
  };

  return (
    <div className="relative flex flex-1 flex-col items-center">
      <span aria-hidden="true" className="h-[22px] text-[12px] leading-[22px] text-[var(--nx-ink-3)]">
        {label}
      </span>
      <div
        ref={list}
        data-no-drag
        role="spinbutton"
        aria-label={label}
        aria-valuenow={value ?? undefined}
        aria-valuetext={value === null ? "还没选" : pad(value)}
        tabIndex={0}
        onScroll={onScroll}
        onKeyDown={(e) => {
          const delta = { ArrowUp: -1, ArrowDown: 1, Enter: 0 }[e.key];
          if (delta === undefined) return;
          e.preventDefault();
          step(atRef.current + delta);
        }}
        className="nxs-wheel nx-scroll h-[124px] w-full overflow-y-auto py-[41px] -outline-offset-2!"
      >
        {Array.from({ length: n * copies }, (_, i) => (
          <div
            key={i}
            aria-hidden="true"
            onClick={() => step(i)}
            className={`nx-num h-[42px] cursor-pointer text-center leading-[42px] ${
              i === at && value !== null
                ? "text-[24px] font-bold text-[var(--aci)]"
                : "text-[17px] text-[var(--nx-ink-3)]"
            }`}
          >
            {pad(options[mod(i, n)])}
          </div>
        ))}
      </div>
    </div>
  );
}

function WheelRow({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative flex px-[16px] pt-[4px] pb-[10px]">
      <span aria-hidden="true" className="absolute inset-x-[12px] top-[66px] h-[44px] rounded-[14px] bg-[#EEF1F4]" />
      {children}
    </div>
  );
}

const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINUTES = Array.from({ length: 12 }, (_, i) => i * 5);
const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

/** 时、分滚轮，分钟每 5 分一格。 */
export function TimeWheels({
  value, fallback, onChange,
}: {
  value: string | null;
  fallback: string;
  onChange(time: string): void;
}) {
  const [hour, minute] = (value ?? fallback).split(":").map(Number);
  // 已有的取值不是 5 的倍数时把它加进去，打开面板不会悄悄改掉它；展开期间不再变，免得滚着滚着格数变了
  const [minutes, setMinutes] = useState(() => withMinute(MINUTES, minute));
  if (!minutes.includes(minute)) setMinutes(withMinute(minutes, minute));
  const latest = useRef({ hour, minute });
  latest.current = { hour, minute };
  const set = (part: Partial<{ hour: number; minute: number }>) => {
    const next = { ...latest.current, ...part };
    latest.current = next;
    onChange(`${pad(next.hour)}:${pad(next.minute)}`);
  };
  return (
    <WheelRow>
      <Wheel label="时" loop options={HOURS} value={value ? hour : null} fallback={hour} onChange={(h) => set({ hour: h })} />
      <Wheel label="分" loop options={minutes} value={value ? minute : null} fallback={minute} onChange={(m) => set({ minute: m })} />
    </WheelRow>
  );
}

function withMinute(list: number[], minute: number): number[] {
  return list.includes(minute) ? list : [...list, minute].sort((a, b) => a - b);
}

/** 年、月、日滚轮。滚过短月时记得原来的日子，滚回长月就恢复。 */
export function DateWheels({
  value, fallback, years, onChange,
}: {
  value: string | null;
  fallback: string;
  years: [number, number];
  onChange(day: string): void;
}) {
  const shown = dayParts(value ?? fallback);
  const wantedDate = useRef(shown.date);
  const latest = useRef(shown);
  latest.current = shown;
  const from = Math.min(years[0], shown.year);
  const to = Math.max(years[1], shown.year);
  const set = (part: Partial<typeof shown>) => {
    if (part.date) wantedDate.current = part.date;
    const { year, month } = { ...latest.current, ...part };
    const day = clampedDay(year, month, wantedDate.current);
    latest.current = dayParts(day);
    onChange(day);
  };
  const pick = (n: number) => (value === null ? null : n);
  return (
    <WheelRow>
      <Wheel
        label="年"
        options={Array.from({ length: to - from + 1 }, (_, i) => from + i)}
        value={pick(shown.year)}
        fallback={shown.year}
        onChange={(year) => set({ year })}
      />
      <Wheel label="月" loop options={MONTHS} value={pick(shown.month)} fallback={shown.month} onChange={(month) => set({ month })} />
      <Wheel
        label="日"
        loop
        options={Array.from({ length: daysInMonth(shown.year, shown.month) }, (_, i) => i + 1)}
        value={pick(shown.date)}
        fallback={shown.date}
        onChange={(date) => set({ date })}
      />
    </WheelRow>
  );
}

/** 小月历；点上方年月切到滚轮，再点切回来。 */
export function DatePanel({
  value, fallback, today, onChange,
}: {
  value: string | null;
  /** 还没选时先翻到哪个月 */
  fallback: string;
  today: string;
  onChange(day: string): void;
}) {
  const [month, setMonth] = useState((value ?? fallback).slice(0, 7));
  const [wheels, setWheels] = useState(false);
  // 滚轮改了日期，或从外面被带着移动时，月历跟着翻
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    if (value) setMonth(value.slice(0, 7));
  }
  const year = Number(today.slice(0, 4));
  const arrow = "flex size-[44px] flex-none items-center justify-center text-[var(--nx-ink-3)]";
  return (
    <div className={wheels ? "pt-[2px]" : "px-[8px] pt-[2px] pb-[8px]"}>
      <div className={`flex items-center ${wheels ? "px-[8px]" : ""}`}>
        <button type="button" data-press="icon" aria-label="上个月" className={`${arrow} ${wheels ? "invisible" : ""}`} onClick={() => setMonth(shiftMonth(month, -1))}>
          <PrevIcon size={20} />
        </button>
        <button
          type="button"
          aria-label={wheels ? "改用月历选日期" : "改用滚轮选年月日"}
          aria-expanded={wheels}
          onClick={() => setWheels(!wheels)}
          className={`nx-num flex h-[44px] flex-1 items-center justify-center gap-[4px] text-[16px] font-bold ${wheels ? "text-[var(--aci)]" : ""}`}
        >
          {month.replace("-", "/")}
          <ChevronTurn open={wheels}>
            <DownIcon size={16} />
          </ChevronTurn>
        </button>
        <button type="button" data-press="icon" aria-label="下个月" className={`${arrow} ${wheels ? "invisible" : ""}`} onClick={() => setMonth(shiftMonth(month, 1))}>
          <NextIcon size={20} />
        </button>
      </div>
      <SwapView swapKey={wheels ? "wheels" : month} axis="x" direction={0}>
        {wheels ? (
          <DateWheels value={value} fallback={value ?? fallback} years={[year - 5, year + 10]} onChange={onChange} />
        ) : (
          <MiniCalendar month={month} value={value} today={today} onPick={onChange} />
        )}
      </SwapView>
    </div>
  );
}

export function MiniCalendar({
  month, value, today, onPick,
}: {
  month: string;
  value: string | null;
  today: string;
  onPick(day: string): void;
}) {
  return (
    <>
      <div
        aria-hidden="true"
        className="grid grid-cols-7 pt-[2px] pb-[6px] text-center text-[12px] leading-none text-[var(--nx-ink-3)]"
      >
        {[..."一二三四五六日"].map((d) => <span key={d}>{d}</span>)}
      </div>
      <div className="grid grid-cols-7">
        {monthCells(month).map((day, i) => {
          if (!day) return <span key={`blank-${i}`} />;
          const picked = day === value;
          const { month: m, date } = dayParts(day);
          return (
            <button
              key={day}
              type="button"
              aria-label={`${m}月${date}日 周${"一二三四五六日"[weekdayIndex(day)]}${day === today ? "，今天" : ""}`}
              aria-pressed={picked}
              onClick={() => onPick(day)}
              className="flex h-[40px] items-center justify-center"
            >
              <span
                className={`nx-num flex size-[36px] items-center justify-center rounded-[11px] text-[15px] leading-none ${
                  picked
                    ? "bg-[color-mix(in_srgb,var(--ac)_62%,#4A5A66)] font-bold text-white shadow-[0_5px_12px_rgb(24_39_75/0.12)]"
                    : day === today
                      ? "font-bold shadow-[inset_0_0_0_2px_var(--aci)]"
                      : "font-medium"
                }`}
              >
                {date}
              </span>
            </button>
          );
        })}
      </div>
    </>
  );
}
