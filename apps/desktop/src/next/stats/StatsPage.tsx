import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useClock } from "../home/useClock";
import { localDay } from "../model/day";
import { EnterStagger, GlideThumb, SwapView } from "../motion";
import { Playback } from "./playback";
import { StatsTip } from "./Popover";
import { periodsOf, type WeekStart } from "./periods";
import { MonthReport, WeekReport, YearReport } from "./reports";
import type { Selection } from "./selection";
import type { StatsPeriod, StatsReport, StatsScope, StatsSource } from "./types";

const SCOPES: { key: StatsScope; label: string }[] = [
  { key: "week", label: "周" },
  { key: "month", label: "月" },
  { key: "year", label: "年" },
];

const REPORTS = { week: WeekReport, month: MonthReport, year: YearReport };

function ScopeSwitch({ scope, onChange }: { scope: StatsScope; onChange: (s: StatsScope) => void }) {
  return (
    <GlideThumb
      activeKey={scope}
      role="group"
      aria-label="统计范围"
      className="flex h-[44px] flex-none rounded-[22px] bg-[rgb(20_24_33/0.06)] p-[4px]"
    >
      {SCOPES.map(({ key, label }) => {
        const active = key === scope;
        return (
          <button
            key={key}
            data-thumb-key={key}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(key)}
            className={`flex-1 rounded-[18px] text-[15px] ${
              active ? "font-bold" : "font-medium text-[var(--nx-ink-2)]"
            }`}
          >
            {label}
          </button>
        );
      })}
    </GlideThumb>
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
    <GlideThumb
      activeKey={current.key}
      variant="underline"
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
            data-thumb-key={key}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(key)}
            className={`nx-num relative h-[44px] flex-none text-[15px] whitespace-nowrap -outline-offset-2! ${
              active ? "font-bold text-[var(--aci)]" : "font-medium text-[var(--nx-ink-3)]"
            }`}
          >
            {label}
          </button>
        );
      })}
    </GlideThumb>
  );
}

type Loaded = { period: StatsPeriod; source: StatsSource; report: StatsReport | null };

export interface StatsPageProps {
  source: StatsSource;
  /** 每周第一天，默认周一 */
  weekStart?: WeekStart;
  /** 待办有变化时加一，页面重新读取 */
  refreshKey?: number;
  /** 从别处跳过来时看哪种范围。每次跳转传新的对象 */
  focus?: { scope?: StatsScope } | null;
}

export default function StatsPage({ source, weekStart = 0, refreshKey = 0, focus }: StatsPageProps) {
  const now = useClock();
  const today = source.today ?? localDay(now);
  const [scope, setScope] = useState<StatsScope>(focus?.scope ?? "week");
  // 每种范围各记住自己选的时间段，来回切不会丢
  const [picked, setPicked] = useState<Partial<Record<StatsScope, string>>>({});
  const periods = useMemo(() => periodsOf(scope, today, weekStart), [scope, today, weekStart]);
  const period = periods.find((p) => p.key === picked[scope]) ?? periods[1];

  const scroller = useRef<HTMLElement>(null);
  useEffect(() => {
    const wanted = focus?.scope;
    if (!wanted) return;
    setScope(wanted);
    setPicked((all) => ({ ...all, [wanted]: undefined }));
    scroller.current?.scrollTo({ top: 0 });
  }, [focus]);

  const [shown, setLoaded] = useState<Loaded | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [selection, setSelection] = useState<Selection | null>(null);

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

  const loadDay = useCallback((day: string) => source.dayItems(day), [source]);
  // 用实际读到的时间段触发切换，避免在等待数据时先播一次空图。
  const shownScope = shown?.period.scope ?? scope;
  const Report = REPORTS[shownScope];
  const index = SCOPES.findIndex((item) => item.key === shownScope);
  const previous = useRef(index);
  const direction = index > previous.current ? 1 : -1;
  useEffect(() => {
    previous.current = index;
  }, [index]);

  return (
    <main
      ref={scroller}
      className="nx-scroll absolute inset-0 box-border flex flex-col gap-[18px] overflow-x-hidden overflow-y-auto overscroll-contain px-[22px] pt-[var(--nx-top)] pb-[calc(var(--nx-nav-h)+24px)]"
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
      <div className="flex-none" {...(shown?.period !== period ? { inert: "" } : {})}>
        <SwapView swapKey={shownScope} axis="x" direction={direction}>
          <EnterStagger id="stats" ready={!!shown?.report} className="flex flex-col gap-[18px]">
            <Playback.Provider value={shown ? `${shownScope}:${shown.period.key}` : ""}>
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
            </Playback.Provider>
          </EnterStagger>
        </SwapView>
      </div>
      <StatsTip selected={selection} onSelect={setSelection} />
    </main>
  );
}
