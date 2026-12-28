import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useClock } from "../home/useClock";
import { localDay } from "../model/day";
import { GlideThumb, PIN_DISTANCE, PinHeader, PinPart, SwapView, SwipePager } from "../motion";
import { canPage } from "../motion/stats";
import { PIN_BLEED, PIN_ROW_OUT, PinCorner, PinTitle } from "../shell/PinTitle";
import { adjacent, awayFromEdges } from "./navigation";
import { PeriodRow, type PeriodIndicator } from "./PeriodRow";
import { Entrance, useEntrance } from "./playback";
import { cached } from "./reportCache";
import { ReportPane } from "./ReportPane";
import { useReports } from "./useReports";
import { StatsTip } from "./Popover";
import { periodsOf, type WeekStart } from "./periods";
import { MonthReport, WeekReport, YearReport } from "./reports";
import type { Selection } from "./selection";
import type { StatsPeriod, StatsScope, StatsSource } from "./types";

const SCOPES: { key: StatsScope; label: string }[] = [
  { key: "week", label: "周" },
  { key: "month", label: "月" },
  { key: "year", label: "年" },
];

const REPORTS = { week: memo(WeekReport), month: memo(MonthReport), year: memo(YearReport) };

/** compact 是置顶后右上角的那一枚：138 × 34，三格各 44 × 28。 */
function ScopeSwitch({ scope, onChange, compact }: {
  scope: StatsScope;
  onChange: (s: StatsScope) => void;
  compact?: boolean;
}) {
  return (
    <GlideThumb
      activeKey={scope}
      role="group"
      aria-label="统计范围"
      className={compact
        ? "flex h-[34px] w-[138px] rounded-[17px] bg-[rgb(112_122_138/0.14)] p-[3px]"
        : "flex h-[44px] flex-none rounded-[22px] bg-[rgb(20_24_33/0.06)] p-[4px]"}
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
            className={compact
              ? `flex-1 rounded-[14px] text-[14px] font-semibold before:absolute before:inset-x-0 before:-inset-y-[8px] ${active ? "" : "text-[var(--nx-ink-2)]"}`
              : `flex-1 rounded-[18px] text-[15px] ${active ? "font-bold" : "font-medium text-[var(--nx-ink-2)]"}`}
          >
            {label}
          </button>
        );
      })}
    </GlideThumb>
  );
}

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

  const [swiped, setSwiped] = useState<StatsPeriod>();
  const [attempt, setAttempt] = useState(0);
  const [selection, setSelection] = useState<Selection | null>(null);

  const selectedIndex = periods.indexOf(period);
  const { shown, waiting, value } = useReports(source, periods, selectedIndex, refreshKey, attempt, swiped);
  const current = shown.periods[shown.index];
  const shownScope = current.scope;
  const before = adjacent(shown.periods, shown.index, -1);
  const after = adjacent(shown.periods, shown.index, 1);
  const indicator = useRef<PeriodIndicator>(null);
  const content = useRef<HTMLDivElement>(null);
  const [placeholder, setPlaceholder] = useState(0);
  const entrance = useEntrance(!!value, source, period, refreshKey);
  const loadDay = useCallback((day: string) => source.dayItems(day), [source]);
  const Report = REPORTS[shownScope];
  const scopeIndex = SCOPES.findIndex(item => item.key === shownScope);
  const previous = useRef({ scopeIndex, index: shown.index });
  const direction = scopeIndex > previous.current.scopeIndex ? 1 : -1;
  const pageDirection = shown.index > previous.current.index ? 1 : -1;
  useLayoutEffect(() => {
    previous.current = { scopeIndex, index: shown.index };
  }, [scopeIndex, shown.index]);
  useLayoutEffect(() => { setSelection(null); }, [source, period, refreshKey, attempt]);

  function choose(key: string, swipe?: StatsPeriod) {
    setSwiped(swipe);
    setPicked(all => ({ ...all, [scope]: key }));
  }

  function pane(item?: StatsPeriod) {
    if (!item) return null;
    const active = item === current;
    const report = cached(source, item);
    return (
      <ReportPane key={item.key} placeholder={placeholder} report={report}>
        {report ? (
          <Report
            period={item}
            report={report}
            today={today}
            weekStart={weekStart}
            loadDay={loadDay}
            selection={active ? selection : null}
            onSelect={setSelection}
          />
        ) : active && shown.failed ? (
          <section
            role="alert"
            className="nx-glass flex flex-none items-center gap-[12px] rounded-[28px] py-[12px] pr-[12px] pl-[16px]"
          >
            <span className="flex-1 text-[15px]">统计没读出来</span>
            <button
              type="button"
              onClick={() => setAttempt(n => n + 1)}
              className="nx-btn-quiet h-[40px] rounded-[20px] px-[16px] text-[14px] font-semibold"
            >
              再试一次
            </button>
          </section>
        ) : null}
      </ReportPane>
    );
  }

  const chooseScope = (next: StatsScope) => {
    setScope(next);
    // 换范围从头看；已经置顶的保持置顶，手指下面的切换钮不会跑掉
    const el = scroller.current;
    if (el) el.scrollTo({ top: Math.min(el.scrollTop, PIN_DISTANCE) });
  };

  return (
    <main
      ref={scroller}
      className="nx-scroll absolute inset-0 box-border flex flex-col gap-[18px] overflow-x-hidden overflow-y-auto overscroll-contain scroll-pt-[calc(var(--nx-top)+48px)] px-[22px] pb-[calc(var(--nx-nav-h)+24px)]"
    >
      {source.sample && (
        <p className="pointer-events-none absolute inset-x-0 top-[calc(var(--nx-top)-24px)] m-0 text-center text-[12px] leading-none text-[var(--nx-ink-3)]">
          示例数据
        </p>
      )}
      <PinHeader className={`${PIN_BLEED} gap-[18px]`}>
        <div className="relative flex min-h-[46px] items-center">
          <PinTitle>统计</PinTitle>
          <PinCorner>
            <ScopeSwitch compact scope={scope} onChange={chooseScope} />
          </PinCorner>
        </div>
        <PinPart {...PIN_ROW_OUT}>
          <ScopeSwitch scope={scope} onChange={chooseScope} />
        </PinPart>
      </PinHeader>
      <PeriodRow
        key={scope}
        periods={periods}
        index={scope === shownScope ? shown.index : selectedIndex}
        ref={indicator}
        onChange={choose}
      />
      <div ref={content} className="stats-content flex-none" {...(waiting ? { inert: "" } : {})}>
        <Entrance.Provider value={entrance.start}>
          <SwapView swapKey={shownScope} axis="x" direction={direction}>
            <SwipePager
              className="stats-pager"
              pageKey={current.key}
              direction={pageDirection}
              gap={0}
              prev={pane(before)}
              current={pane(current)}
              next={pane(after)}
              canPrev={!!before}
              canNext={!!after}
              onPrev={() => before && choose(before.key, before)}
              onNext={() => after && choose(after.key, after)}
              canStart={event => awayFromEdges(event.clientX, window.innerWidth)}
              shouldClaim={canPage}
              onSwipeStart={() => {
                setSelection(null);
                // 滑到尚未读完的邻页时不能塌到零高，否则浏览器会重置滚动位置。
                setPlaceholder(content.current?.getBoundingClientRect().height ?? 0);
                entrance.finish();
              }}
              onOffset={offset => indicator.current?.move(offset)}
            />
          </SwapView>
        </Entrance.Provider>
      </div>
      <StatsTip selected={selection} onSelect={setSelection} />
    </main>
  );
}
