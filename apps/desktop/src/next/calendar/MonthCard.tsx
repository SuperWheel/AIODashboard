import { useMemo, type CSSProperties, type KeyboardEvent } from "react";
import type { DayView } from "../days/types";
import { formatShortDay, monthOf, weekdayOrder, type WeekStart } from "../model/day";
import DayCell from "./DayCell";
import { monthGrid, pageCursor, WEEKDAYS, type Cursor } from "./dates";
import { cardHeights, gridGeometry, progressOf, ROW_GAP } from "./layout";
import type { CalendarDay, Detent } from "./types";
import type { useCardDrag } from "./useCardDrag";

interface PanelProps {
  cursor: Cursor;
  today: string;
  days: ReadonlyMap<string, CalendarDay>;
  specials: ReadonlyMap<string, DayView[]>;
  weekStart: WeekStart;
  height: number;
  progress: number;
  /** 卡片顶边到底栏上沿 */
  space: number;
  width: number;
  /** 正在动：裁掉露在外面的行 */
  clipped: boolean;
  onPick: (day: string, cell: HTMLElement) => void;
}

/** 一页日期格：整月，或整月里只露出选中那一行。 */
function Panel({
  cursor, today, days, specials, weekStart, height, progress, space, width, clipped, onPick,
}: PanelProps) {
  const grid = useMemo(() => monthGrid(cursor.month, weekStart), [cursor.month, weekStart]);
  const rows = grid.length / 7;
  const focusRow = Math.max(0, Math.floor(grid.indexOf(cursor.selected) / 7));
  const { row, shift } = gridGeometry(height, progress, rows, focusRow);
  const fullRow = gridGeometry(cardHeights(rows, space)[2], 2, rows, focusRow).row;
  // 内边距和边框两侧各 9，列间 6 个 2px，条目左右内边距各 2
  const lineWidth = (width - 18 - 12) / 7 - 4;
  const weekOnly = progress === 0 && !clipped;
  return (
    <div
      className="grid grid-cols-[repeat(7,minmax(0,1fr))] gap-[2px]"
      style={{ gridAutoRows: row, rowGap: ROW_GAP, transform: shift ? `translateY(${shift}px)` : undefined }}
    >
      {grid.map((day, i) => {
        const offRow = Math.floor(i / 7) !== focusRow;
        // 单周静止时其余几行只占位，不能被点到或读到
        if (weekOnly && offRow) return <span key={day} />;
        return (
          <DayCell
            key={day}
            day={day}
            info={days.get(day)}
            specials={specials.get(day)}
            inMonth={monthOf(day) === cursor.month}
            isToday={day === today}
            selected={day === cursor.selected}
            offRow={offRow}
            fullRow={fullRow}
            lineWidth={lineWidth}
            onPick={onPick}
          />
        );
      })}
    </div>
  );
}

function Legend() {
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

const DETENT_LABEL = ["单周", "整月", "整月展开"];

export default function MonthCard({
  cursor, today, days, specials, weekStart, detent, space, width, drag, onPick,
}: {
  cursor: Cursor;
  today: string;
  days: ReadonlyMap<string, CalendarDay>;
  specials: ReadonlyMap<string, DayView[]>;
  weekStart: WeekStart;
  detent: Detent;
  space: number;
  width: number;
  drag: ReturnType<typeof useCardDrag>;
  onPick: (day: string, cell: HTMLElement) => void;
}) {
  const { height, dragging, dx } = drag;
  const grid = useMemo(() => monthGrid(cursor.month, weekStart), [cursor.month, weekStart]);
  const rows = grid.length / 7;
  const progress = progressOf(height, cardHeights(rows, space));
  const { view, foot } = gridGeometry(height, progress, rows, 0);
  const q = Math.max(0, progress - 1);
  const radius = `28px 28px ${28 * (1 - q)}px ${28 * (1 - q)}px`;
  const paging = dx !== null;
  const byWeek = detent === 0;

  let label = `${Number(cursor.month.slice(0, 4))} 年 ${Number(cursor.month.slice(5))} 月，${DETENT_LABEL[detent]}`;
  if (byWeek) {
    const row = Math.max(0, Math.floor(grid.indexOf(cursor.selected) / 7));
    label = `${formatShortDay(grid[row * 7])}到${formatShortDay(grid[row * 7 + 6])}这一周`;
  }

  const common = {
    today, days, specials, weekStart, height, progress, space, width, clipped: dragging || paging, onPick,
  };

  const onHandleKey = (event: KeyboardEvent) => {
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    drag.moveTo(Math.max(0, Math.min(2, detent + step)) as Detent);
  };

  return (
    <section
      aria-label={label}
      onPointerDown={drag.onPointerDown}
      className="nx-glass relative box-border flex flex-none touch-none select-none flex-col p-2"
      style={{
        height,
        borderRadius: radius,
        borderBottomColor: q === 1 ? "transparent" : undefined,
        "--q": q,
        "--p": Math.min(1, progress),
      } as CSSProperties}
    >
      <div
        aria-hidden="true"
        className="grid flex-none grid-cols-7 gap-[2px] pb-1 pt-1.5 text-center text-[12px] leading-none text-[var(--nx-ink-3)]"
      >
        {weekdayOrder(weekStart).map((i) => <span key={i}>{WEEKDAYS[i]}</span>)}
      </div>
      <div className={`relative flex-none ${dragging || paging ? "overflow-hidden" : ""}`} style={{ height: view }}>
        <div style={{ transform: paging ? `translateX(${dx}px)` : undefined }}>
          <Panel cursor={cursor} {...common} />
          {paging && ([-1, 1] as const).map((step) => (
            <div
              key={step}
              aria-hidden="true"
              className="absolute inset-x-0 top-0"
              style={{ transform: `translateX(${step * width}px)` }}
            >
              <Panel cursor={pageCursor(cursor, byWeek, step, today)} {...common} />
            </div>
          ))}
        </div>
      </div>
      <div
        className="relative box-border flex flex-none items-center px-1.5 pt-[2px] text-[11px] leading-none text-[var(--nx-ink-3)]"
        style={{ height: foot }}
      >
        <div aria-hidden="true" className="flex flex-1 items-center" style={{ opacity: Math.max(0, 1 - q * 2.4) }}>
          <Legend />
        </div>
        <button
          type="button"
          aria-label={`现在是${DETENT_LABEL[detent]}，按下切换；上下方向键收起或展开`}
          onKeyDown={onHandleKey}
          onClick={() => drag.moveTo(((detent + 1) % 3) as Detent)}
          className="absolute left-1/2 -ml-[34px] h-[34px] w-[68px] cursor-grab border-0 bg-transparent p-0"
          style={{ top: 11 - 3 * q - 14.5 }}
        >
          <span className="mx-auto block h-[5px] w-9 rounded-[3px] bg-[rgb(20_24_33/0.18)]" />
        </button>
      </div>
    </section>
  );
}
