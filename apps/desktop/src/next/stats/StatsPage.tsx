import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useClock } from "../home/useClock";
import { localDay } from "../model/day";
import { periodsOf, type WeekStart } from "./periods";
import { MonthReport, WeekReport, YearReport } from "./reports";
import { KEEP_OPEN_SELECTOR, type Selection } from "./selection";
import type { StatsPeriod, StatsReport, StatsScope, StatsSource } from "./types";

const SCOPES: { key: StatsScope; label: string }[] = [
  { key: "week", label: "周" },
  { key: "month", label: "月" },
  { key: "year", label: "年" },
];

const REPORTS = { week: WeekReport, month: MonthReport, year: YearReport };

function ScopeSwitch({ scope, onChange }: { scope: StatsScope; onChange: (s: StatsScope) => void }) {
  return (
    <div
      role="group"
      aria-label="统计范围"
      className="flex h-[44px] flex-none rounded-[22px] bg-[rgb(20_24_33/0.06)] p-[4px]"
    >
      {SCOPES.map(({ key, label }) => {
        const active = key === scope;
        return (
          <button
            key={key}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(key)}
            className={`flex-1 rounded-[18px] text-[15px] ${
              active ? "font-bold" : "font-medium text-[var(--nx-ink-2)]"
            }`}
            style={
              active
                ? {
                    background: "linear-gradient(180deg, #fff, rgb(255 255 255 / 0.82))",
                    boxShadow: "0 3px 8px rgb(24 39 75 / 0.1), inset 0 1px 0 #fff",
                  }
                : undefined
            }
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

function PeriodRow({
  periods,
  current,
  onChange,
}: {
  periods: StatsPeriod[];
  current: StatsPeriod;
  onChange: (key: string) => void;
}) {
  const fade = "linear-gradient(to right, #000 calc(100% - 44px), transparent)";
  return (
    <div
      role="group"
      aria-label="选择时间段"
      className="nx-scroll -mt-[4px] -mr-[22px] -mb-[6px] flex h-[44px] flex-none gap-[22px] overflow-x-auto overscroll-x-contain pr-[44px] pl-[6px]"
      style={{ maskImage: fade, WebkitMaskImage: fade }}
    >
      {periods.map(({ key, label }) => {
        const active = key === current.key;
        return (
          <button
            key={key}
            type="button"
            aria-pressed={active}
            onClick={(e) => {
              e.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" });
              onChange(key);
            }}
            className={`nx-num relative h-[44px] flex-none text-[15px] whitespace-nowrap ${
              active ? "font-bold text-[var(--aci)]" : "font-medium text-[var(--nx-ink-3)]"
            }`}
          >
            {label}
            {active && (
              <span
                aria-hidden="true"
                className="absolute bottom-[4px] left-1/2 -ml-[8px] h-[3px] w-[16px] rounded-[2px] bg-[var(--ac)]"
              />
            )}
          </button>
        );
      })}
    </div>
  );
}

type Loaded = { period: StatsPeriod; source: StatsSource; report: StatsReport | null };

export interface StatsPageProps {
  source: StatsSource;
  /** 每周第一天，默认周一 */
  weekStart?: WeekStart;
  /** 待办有变化时加一，页面重新读取 */
  refreshKey?: number;
}

export default function StatsPage({ source, weekStart = 0, refreshKey = 0 }: StatsPageProps) {
  const now = useClock();
  const today = source.today ?? localDay(now);
  const [scope, setScope] = useState<StatsScope>("week");
  // 每种范围各记住自己选的时间段，来回切不会丢
  const [picked, setPicked] = useState<Partial<Record<StatsScope, string>>>({});
  const periods = useMemo(() => periodsOf(scope, today, weekStart), [scope, today, weekStart]);
  const period = periods.find((p) => p.key === picked[scope]) ?? periods[1];

  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [selection, setSelection] = useState<Selection | null>(null);
  const scroller = useRef<HTMLElement>(null);

  useEffect(() => {
    let live = true;
    setSelection(null);
    source.report(period).then(
      (report) => live && setLoaded({ period, source, report }),
      () => live && setLoaded({ period, source, report: null }),
    );
    return () => {
      live = false;
    };
  }, [source, period, refreshKey, attempt]);

  // 小窗的位置是按当时的宽度算的，转屏后就不准了
  useEffect(() => {
    if (!selection) return;
    const close = () => setSelection(null);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("resize", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [selection]);

  const loadDay = useCallback((day: string) => source.dayItems(day), [source]);
  // 同一种范围里切换时先留着上一段的内容，读到了再换，页面不会闪空
  const shown = loaded?.period.scope === scope ? loaded : null;
  const Report = REPORTS[scope];

  return (
    <main
      ref={scroller}
      className="nx-scroll absolute inset-0 box-border flex flex-col gap-[18px] overflow-x-hidden overflow-y-auto overscroll-contain px-[22px] pt-[var(--nx-top)] pb-[calc(var(--nx-nav-h)+24px)]"
      onPointerDown={(e) => {
        if (selection && !(e.target as Element).closest(KEEP_OPEN_SELECTOR)) setSelection(null);
      }}
    >
      {source.sample && (
        <p className="pointer-events-none absolute inset-x-0 top-[calc(var(--nx-top)-24px)] m-0 text-center text-[12px] leading-none text-[var(--nx-ink-3)]">
          示例数据
        </p>
      )}
      <header className="flex min-h-[46px] flex-none items-center">
        <h1 className="m-0 text-[32px] leading-[1.1] font-bold tracking-[-0.3px]">统计</h1>
      </header>
      <ScopeSwitch
        scope={scope}
        onChange={(next) => {
          setScope(next);
          scroller.current?.scrollTo({ top: 0 });
        }}
      />
      <PeriodRow
        key={scope}
        periods={periods}
        current={period}
        onChange={(key) => setPicked((all) => ({ ...all, [scope]: key }))}
      />
      {shown &&
        (shown.report ? (
          <Report
            period={shown.period}
            report={shown.report}
            today={today}
            weekStart={weekStart}
            loadDay={loadDay}
            selection={selection}
            onSelect={setSelection}
          />
        ) : (
          <section
            role="alert"
            className="nx-glass flex flex-none items-center gap-[12px] rounded-[28px] py-[12px] pr-[12px] pl-[16px]"
          >
            <span className="flex-1 text-[15px]">统计没读出来</span>
            <button
              type="button"
              onClick={() => setAttempt((n) => n + 1)}
              className="nx-btn-quiet h-[40px] rounded-[20px] px-[16px] text-[14px] font-semibold"
            >
              再试一次
            </button>
          </section>
        ))}
    </main>
  );
}
