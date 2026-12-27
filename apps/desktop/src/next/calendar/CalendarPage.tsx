import "./calendar.css";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { addDays, localDay, monthOf } from "../model/day";
import { useClock } from "../home/useClock";
import { monthGrid, monthTitle, pageCursor, type Cursor } from "./dates";
import { DayList, UpcomingList } from "./DayList";
import DayPopover from "./DayPopover";
import { More, Plus } from "./icons";
import { cardHeights, popoverBox, progressOf } from "./layout";
import MonthCard from "./MonthCard";
import MoreMenu, { MORE_ITEMS, type MoreAction } from "./MoreMenu";
import PlaceholderPanel from "./PlaceholderPanel";
import type { CalendarSource, Detent } from "./types";
import { useCalendar } from "./useCalendar";
import { useCardDrag } from "./useCardDrag";

/** 「接下来」往后看几天 */
const UPCOMING_DAYS = 7;

export interface CalendarPageProps {
  source: CalendarSource;
  /** 缺省是本机的今天；示例数据用固定的一天 */
  today?: string;
  /** 变了就重新读取，助手或新建面板写入之后用 */
  refreshKey?: number;
  /** 「添加日程」和「添加到这一天」，开始日期预填成 date */
  onNewEvent: (date: string) => void;
  /** 长按任务，或读屏器激活 */
  onOpenDetail: (id: string) => void;
  /** 左滑后点了删除。删除前的确认窗由外面弹 */
  onDeleteTodo: (id: string) => void;
  /** 点特殊日那一行；不给就不可点 */
  onOpenSpecial?: (id: string) => void;
  /** 更多菜单的三项；不给就弹占位面板 */
  onMore?: Partial<Record<MoreAction, () => void>>;
}

/** 页面和卡片的实际尺寸。底栏高度从内边距反推，跟着安全区变。 */
function useMetrics() {
  const main = useRef<HTMLElement>(null);
  const header = useRef<HTMLElement>(null);
  const [metrics, setMetrics] = useState({ width: 0, cardTop: 0, bottom: 0 });
  useLayoutEffect(() => {
    const measure = () => {
      const el = main.current;
      const head = header.current;
      // 切到别的页面被隐藏时尺寸是 0，保留原来的
      if (!el || !head || !el.clientWidth) return;
      const style = getComputedStyle(el);
      setMetrics({
        width: el.clientWidth,
        cardTop: head.offsetTop + head.offsetHeight + parseFloat(style.rowGap),
        bottom: el.clientHeight - (parseFloat(style.paddingBottom) - 24),
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(main.current!);
    return () => observer.disconnect();
  }, []);
  return { main, header, ...metrics };
}

export default function CalendarPage({
  source, today: fixedToday, refreshKey = 0,
  onNewEvent, onOpenDetail, onDeleteTodo, onOpenSpecial, onMore,
}: CalendarPageProps) {
  const now = useClock();
  const today = fixedToday ?? localDay(now);
  const [cursor, setCursor] = useState<Cursor>(() => ({ month: monthOf(today), selected: today }));
  const [detent, setDetent] = useState<Detent>(1);
  const [opened, setOpened] = useState<{ day: string; x: number; y: number } | null>(null);
  const [menu, setMenu] = useState(false);
  const [panel, setPanel] = useState<MoreAction | null>(null);

  const { main, header, width, cardTop, bottom } = useMetrics();
  const space = bottom - cardTop;
  const cardWidth = Math.max(0, width - 44);
  const rows = useMemo(() => monthGrid(cursor.month).length / 7, [cursor.month]);
  const heights = useMemo(() => cardHeights(rows, space), [rows, space]);

  const onPage = useCallback((step: -1 | 1) => {
    setCursor((c) => pageCursor(c, detent === 0, step, today));
  }, [detent, today]);
  const drag = useCardDrag({ heights, width: cardWidth, detent, onDetent: setDetent, onPage });
  const progress = progressOf(drag.height, heights);
  const full = detent === 2 && !drag.dragging;

  // 整月展开铺满一屏，不再滚动；换档时回到顶部，卡片才对得齐
  useEffect(() => {
    main.current?.scrollTo({ top: 0, behavior: "smooth" });
  }, [detent, main]);

  const upcomingRange = progress < 1
    ? `${addDays(cursor.selected, 1)}/${addDays(cursor.selected, UPCOMING_DAYS)}`
    : null;
  const data = useCalendar(
    source, cursor.month, cursor.selected, opened?.day ?? null, upcomingRange, refreshKey,
  );

  const onPick = useCallback((day: string, cell: HTMLElement) => {
    if (detent === 2) {
      const page = main.current!.getBoundingClientRect();
      const rect = cell.getBoundingClientRect();
      setOpened({
        day,
        x: rect.left - page.left + rect.width / 2,
        y: rect.top - page.top + rect.height / 2,
      });
      // 点到邻月的格子时不翻页，否则小卡片背后的月历会跳走
      setCursor((c) => ({ ...c, selected: day }));
      return;
    }
    setCursor({ month: monthOf(day), selected: day });
  }, [detent, main]);
  const closeOpened = useCallback(() => setOpened(null), []);

  const actions = { onToggleDone: data.toggleDone, onOpenDetail, onDeleteTodo, onOpenSpecial };
  const round = "nx-glass flex size-[46px] flex-none items-center justify-center rounded-full p-0";

  return (
    <>
      <main
        ref={main}
        className={`nx-scroll absolute inset-0 box-border flex flex-col gap-[18px] overscroll-contain px-[22px] pb-[calc(var(--nx-nav-h)+24px)] pt-[var(--nx-top)] ${full ? "overflow-hidden" : "overflow-y-auto"}`}
      >
        <header ref={header} className="flex min-h-[46px] flex-none items-center gap-[10px]">
          <h1 className="nx-num m-0 min-w-0 flex-1 text-[32px] font-bold leading-[1.1] tracking-[-0.3px]">
            {monthTitle(cursor.month)}
          </h1>
          <button type="button" aria-label="添加日程" className={round} onClick={() => onNewEvent(cursor.selected)}>
            <Plus size={22} />
          </button>
          <button
            type="button"
            aria-label="更多"
            aria-haspopup="menu"
            aria-expanded={menu}
            className={round}
            onClick={() => setMenu(true)}
          >
            <More size={22} />
          </button>
        </header>
        {width > 0 && (
          <MonthCard
            cursor={cursor}
            today={today}
            days={data.days}
            detent={detent}
            space={space}
            width={cardWidth}
            drag={drag}
            onPick={onPick}
          />
        )}
        {!full && (
          <DayList
            day={cursor.selected}
            today={today}
            state={data.main}
            actions={actions}
            onAdd={onNewEvent}
            onRetry={data.reload}
          />
        )}
        {progress < 1 && data.upcoming && data.upcoming.length > 0 && (
          <UpcomingList items={data.upcoming} today={today} actions={actions} />
        )}
      </main>
      {opened && (
        <DayPopover
          key={opened.day}
          day={opened.day}
          today={today}
          state={data.popup}
          box={popoverBox(opened, { width, top: cardTop, bottom })}
          onClose={closeOpened}
          onToggleDone={data.toggleDone}
          onOpenDetail={onOpenDetail}
        />
      )}
      {menu && (
        <MoreMenu
          onClose={() => setMenu(false)}
          onPick={(action) => {
            setMenu(false);
            const handler = onMore?.[action];
            if (handler) handler();
            else setPanel(action);
          }}
        />
      )}
      {panel && (
        <PlaceholderPanel
          title={MORE_ITEMS.find((item) => item.key === panel)!.label}
          onClose={() => setPanel(null)}
        />
      )}
    </>
  );
}
