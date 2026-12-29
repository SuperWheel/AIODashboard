import { memo, type CSSProperties, type ReactNode } from "react";
import { DEFAULT_EVENT_COLOR } from "../days/color";
import type { DayView } from "../days/types";
import { formatShortDay, monthOf, weekdayOrder, type WeekStart } from "../model/day";
import { DURATION, EASE, SnapCalendar, SwipePager, type CalendarView } from "../motion";
import type { SystemEvent } from "../system/types";
import DayCell from "./DayCell";
import { type calendarPages, WEEKDAYS } from "./dates";
import { CARD_RADIUS, CLIP_BLEED, FOOTER_HEIGHT, fullGrid, gridRange, isFullSettled, legendHasSystem, monthMorph, ROW_HEIGHT } from "./layout";
import type { CalendarDay } from "./types";

type Page = ReturnType<typeof calendarPages>["current"];
interface GridProps {
  today: string;
  days: ReadonlyMap<string, CalendarDay>;
  specials: ReadonlyMap<string, DayView[]>;
  /** 每天的系统日程，没开启时是空的 */
  systemEvents: ReadonlyMap<string, SystemEvent[]>;
  space: number;
  width: number;
  onPick: (day: string, cell: HTMLElement) => void;
}

const Grid = memo(function Grid({
  page, weekly, today, days, specials, systemEvents, space, width, onPick,
}: GridProps & { page: Page; weekly: boolean }) {
  const rows = page.days.length / 7;
  const { month, growth, fullRow } = gridRange(rows, space);
  // 内边距和边框两侧各 9，列间 6 个 2px，条目左右内边距各 2
  const lineWidth = (width - 18 - 12) / 7 - 4;
  return (
    <div
      className="relative grid box-border grid-cols-7 gap-x-[2px]"
      style={{
        height: `calc(${month}px + ${growth}px * var(--cal-t))`,
        paddingBottom: "calc(1px * var(--cal-tail))",
        gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`,
        rowGap: 2,
        top: weekly ? `calc(var(--cal-focus) - ${page.weekIndex * ROW_HEIGHT}px)` : undefined,
      }}
    >
      {page.days.map((day, i) => (
        <DayCell
          key={day}
          day={day}
          info={days.get(day)}
          specials={specials.get(day)}
          systemEvents={systemEvents.get(day)?.length}
          inMonth={monthOf(day) === page.cursor.month}
          isToday={day === today}
          selected={day === page.cursor.selected}
          offWeek={weekly && Math.floor(i / 7) !== page.weekIndex}
          fullRow={fullRow}
          lineWidth={lineWidth}
          onPick={onPick}
        />
      ))}
    </div>
  );
});

function Legend({ system }: { system: boolean }) {
  return (
    <>
      <span className="flex items-center gap-1">
        <span>事少</span>
        {[1, 2, 3, 4].map((level) => (
          <span key={level} className={`cal-lv-${level} size-[10px] rounded-[3.5px]`} />
        ))}
        <span>多</span>
      </span>
      <span className="flex-1" />
      <span className="flex items-center gap-[5px]">
        <span className="size-1 rounded-full bg-[var(--nx-ink)]" />
        还没做完
      </span>
      {system && (
        <span className="ml-[10px] flex items-center gap-[5px]">
          <span className="size-1 rounded-full" style={{ background: DEFAULT_EVENT_COLOR }} />
          系统日程
        </span>
      )}
      <span className="ml-[10px] flex items-center gap-[5px]">
        <span className="flex">
          <span className="size-[5px] rounded-full bg-[#C4588F]" />
          <span className="-ml-[1.5px] size-[5px] rounded-full bg-[#C08424]" />
        </span>
        特殊日
      </span>
    </>
  );
}

const labels = { week: "单周", month: "整月", full: "整月展开" };
const nextView = { week: "month", month: "full", full: "week" } as const;

export default function MonthCard({
  current, prev, next, weekStart, view, onViewChange, direction, onPrev, onNext, children, ...grid
}: GridProps & {
  current: Page;
  prev: Page;
  next: Page;
  weekStart: WeekStart;
  view: CalendarView;
  onViewChange: (view: CalendarView) => void;
  direction?: -1 | 1;
  onPrev: () => void;
  onNext: () => void;
  children: ReactNode;
}) {
  const weekly = view === "week";
  const { weekIndex, weekKey, days, cursor: { month } } = current;
  const shown = weekly ? days.slice(weekIndex * 7, weekIndex * 7 + 7) : days;
  const full = fullGrid(days.length / 7, grid.space);
  const label = weekly
    ? `${formatShortDay(weekKey)}到${formatShortDay(days[weekIndex * 7 + 6])}这一周`
    : `${Number(month.slice(0, 4))} 年 ${Number(month.slice(5))} 月，${labels[view]}`;
  const page = (value: Page) => <Grid {...grid} page={value} weekly={weekly} />;

  return (
    <SnapCalendar
      role="region"
      aria-label={label}
      className="nx-glass cal-card p-2"
      bodyClassName="nx-scroll cal-list"
      style={{
        borderRadius: CARD_RADIUS,
        "--cal-enter": `${DURATION.base}ms`,
        "--cal-exit": `${DURATION.press}ms`,
        "--cal-ease": EASE.out,
        "--cal-focus": `${weekIndex * ROW_HEIGHT}px`,
        "--cal-month": `${days.length / 7 * ROW_HEIGHT}px`,
        "--cal-footer": `${FOOTER_HEIGHT}px`,
        "--cal-bleed": `${-CLIP_BLEED}px`,
      } as CSSProperties}
      view={view}
      onViewChange={onViewChange}
      rowHeight={ROW_HEIGHT}
      fullHeight={full.fullHeight}
      weekIndex={weekIndex}
      header={
        <div aria-hidden="true" className="grid grid-cols-7 gap-[2px] pb-1 pt-1.5 text-center text-[12px] leading-none text-[var(--nx-ink-3)]">
          {weekdayOrder(weekStart).map(i => <span key={i}>{WEEKDAYS[i]}</span>)}
        </div>
      }
      morph={{ style: monthMorph, isSettled: isFullSettled }}
      month={
        <SwipePager
          className="cal-compact"
          pageKey={weekly ? weekKey : month}
          prev={page(prev)} current={page(current)} next={page(next)}
          direction={direction} onPrev={onPrev} onNext={onNext} gap={18}
        />
      }
      footer={
        <>
          <div aria-hidden="true" className="cal-legend absolute inset-x-0 bottom-0 flex h-6 items-center px-1.5 pt-[2px] text-[11px] leading-none text-[var(--nx-ink-3)]">
            <Legend system={legendHasSystem(shown, grid.systemEvents, grid.width)} />
          </div>
          <button
            type="button"
            aria-label={`现在是${labels[view]}，按下切换；上下方向键收起或展开`}
            onKeyDown={event => {
              if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
              event.preventDefault();
              if (event.key === "ArrowDown") onViewChange(weekly ? "month" : "full");
              else onViewChange(view === "full" ? "month" : "week");
            }}
            onClick={() => onViewChange(nextView[view])}
            className="cal-handle absolute left-1/2 -ml-[34px] h-[34px] w-[68px] cursor-grab border-0 bg-transparent p-0"
          >
            <span className="mx-auto block h-[5px] w-9 rounded-[3px] bg-[rgb(20_24_33/0.18)]" />
          </button>
        </>
      }
    >
      {children}
    </SnapCalendar>
  );
}
