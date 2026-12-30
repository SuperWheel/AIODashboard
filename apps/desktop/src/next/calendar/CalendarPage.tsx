import "./calendar.css";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { TodoSource } from "../api/source";
import { daysOn } from "../days/schedule";
import type { DayView, SpecialDay } from "../days/types";
import { useClock } from "../home/useClock";
import { addDays, localDay, minuteOf, monthOf, type WeekStart } from "../model/day";
import { EnterStagger, type CalendarView } from "../motion";
import { upcomingEvents } from "../system/events";
import { staleText } from "../system/feed";
import SystemEventDialog from "../system/SystemEventDialog";
import type { SystemEvent, SystemSource } from "../system/types";
import { useSystemEvents } from "../system/useSystemEvents";
import { useTaskLayer } from "../todo/useTaskLayer";
import { calendarPages, monthTitle, type Cursor } from "./dates";
import { DayList, UpcomingList } from "./DayList";
import DayPopover from "./DayPopover";
import { More, Plus } from "./icons";
import { popoverBox } from "./layout";
import MonthCard from "./MonthCard";
import MoreMenu, { MORE_ITEMS, type MoreAction } from "./MoreMenu";
import PlaceholderPanel from "./PlaceholderPanel";
import { createCalendarSource } from "./source";
import { createSystemLines } from "./systemLines";
import { useCalendar } from "./useCalendar";

/** 「接下来」往后看几天 */
const UPCOMING_DAYS = 7;

export interface CalendarPageProps {
  source: TodoSource;
  /** 全部特殊日，按显示顺序（useDays 的 all） */
  specials: SpecialDay[];
  /** 系统日历。没开启时只查一次开关 */
  system: SystemSource;
  /** 系统日程转成了待办，或者删掉了 */
  onSystemChanged: () => void;
  weekStart: WeekStart;
  /** 变了就重新读取，助手或新建面板写入之后用 */
  refreshKey?: number;
  /** 从别处跳过来时停在哪一天。每次跳转传新的对象 */
  focus?: { day?: string } | null;
  /** 「添加日程」和「添加到这一天」，开始日期预填成 date */
  onNewEvent: (date: string) => void;
  /** 任务详情里点「编辑」，或者点一下日程行 */
  onEditTodo: (id: string) => void;
  /** 点特殊日那一行 */
  onOpenSpecial: (view: DayView) => void;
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
        bottom: el.clientHeight - parseFloat(style.paddingBottom),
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
  source, specials, system, onSystemChanged, weekStart, refreshKey = 0, focus,
  onNewEvent, onEditTodo, onOpenSpecial, onMore,
}: CalendarPageProps) {
  const now = useClock();
  const today = localDay(now);
  const [{ cursor, direction }, setPage] = useState<{ cursor: Cursor; direction?: -1 | 1 }>(
    () => {
      const selected = focus?.day ?? today;
      return { cursor: { month: monthOf(selected), selected } };
    },
  );
  const [view, setView] = useState<CalendarView>("month");
  const [opened, setOpened] = useState<{ day: string; cell: HTMLElement; x: number; y: number } | null>(null);
  const [menu, setMenu] = useState<HTMLButtonElement | null>(null);
  const [panel, setPanel] = useState<MoreAction | null>(null);
  const { main, header, width, cardTop, bottom } = useMetrics();
  const weekly = view === "week";
  const changeView = useCallback((next: CalendarView) => {
    setPage(({ cursor }) => ({ cursor }));
    setView(next);
  }, []);
  const navigate = useCallback((target: Cursor) => {
    setPage(({ cursor }) => ({
      cursor: target,
      direction: (target.month !== cursor.month ? target.month > cursor.month : target.selected > cursor.selected) ? 1 : -1,
    }));
  }, []);
  const arrived = useRef(focus);
  useEffect(() => {
    // 刚打开页面时已经停在那一天了
    if (arrived.current === focus) return;
    arrived.current = focus;
    if (!focus?.day) return;
    setOpened(null);
    // 整月视图里没有当天清单，看不出跳到了哪一天
    setView((now) => (now === "full" ? "month" : now));
    navigate({ month: monthOf(focus.day), selected: focus.day });
  }, [focus, navigate]);
  const { current, prev, next, from, to } = useMemo(
    () => calendarPages(cursor, weekly, today, weekStart),
    [cursor, weekly, today, weekStart],
  );
  const onPrev = () => setPage({ cursor: prev.cursor, direction: -1 });
  const onNext = () => setPage({ cursor: next.cursor, direction: 1 });

  const [nextFrom, nextTo] = [addDays(cursor.selected, 1), addDays(cursor.selected, UPCOMING_DAYS)];
  const calendar = useMemo(() => createCalendarSource(source), [source]);
  const data = useCalendar(calendar, {
    from, to,
    selected: cursor.selected,
    opened: opened?.day ?? null,
    upcoming: weekly ? `${nextFrom}/${nextTo}` : null,
    refreshKey,
    minute: minuteOf(now),
  });
  const specialsByDay = useMemo(() => {
    const map = new Map<string, DayView[]>();
    for (let day = from; day <= to; day = addDays(day, 1)) {
      const views = daysOn(specials, day, today);
      if (views.length > 0) map.set(day, views);
    }
    return map;
  }, [specials, from, to, today]);
  const specialsOn = (day: string) => specialsByDay.get(day) ?? [];
  const nextSpecials = weekly
    ? Array.from({ length: UPCOMING_DAYS }, (_, i) => specialsOn(addDays(nextFrom, i))).flat()
    : [];
  const events = useSystemEvents(system, from, weekly && nextTo > to ? nextTo : to);
  const [linesFor] = useState(createSystemLines);
  const stale = staleText(events);
  const nextEvents = weekly ? upcomingEvents(events.byDay, nextFrom, nextTo, now) : [];
  const [openedEvent, setOpenedEvent] = useState<SystemEvent | null>(null);
  const closeEvent = useCallback(() => setOpenedEvent(null), []);
  const { openDetail, swipe, swipeOpenId, closeSwipe, layer } = useTaskLayer({
    source, today, list: data, onEditTodo,
  });
  // 换了一天，上一天露出的删除钮要收回去
  useEffect(closeSwipe, [closeSwipe, cursor.selected]);

  const onPick = useCallback((day: string, cell: HTMLElement) => {
    if (view === "full") {
      const page = main.current!.getBoundingClientRect();
      const rect = cell.getBoundingClientRect();
      setOpened({
        day, cell,
        x: rect.left - page.left + rect.width / 2,
        y: rect.top - page.top + rect.height / 2,
      });
      // 点到邻月的格子时不翻页，否则小卡片背后的月历会跳走
      setPage(({ cursor }) => ({ cursor: { month: cursor.month, selected: day } }));
      return;
    }
    navigate({ month: monthOf(day), selected: day });
  }, [view, main, navigate]);
  const closeOpened = useCallback(() => setOpened(null), []);

  const actions = {
    onToggleDone: data.toggleDone, onOpenDetail: openDetail, onOpenSpecial, onOpenEvent: onEditTodo, onOpenSystem: setOpenedEvent, now,
    swipe, swipeOpenId,
  };
  const round = "nx-glass flex size-[46px] flex-none items-center justify-center rounded-full p-0";

  return (
    <>
      <main
        ref={main}
        className="absolute inset-0 box-border flex flex-col gap-[18px] overflow-hidden px-[22px] pb-[var(--nx-nav-h)] pt-[var(--nx-top)]"
      >
        <header ref={header} className="flex min-h-[46px] flex-none items-center gap-[10px]">
          <h1 className="nx-num m-0 flex-1 text-[32px] font-bold leading-[1.1] tracking-[-0.3px]">
            {monthTitle(cursor.month)}
          </h1>
          <button type="button" data-press="icon" aria-label="添加日程" className={round} onClick={() => onNewEvent(cursor.selected)}>
            <Plus size={22} />
          </button>
          <button
            type="button"
            data-press="icon"
            aria-label="更多"
            aria-haspopup="menu"
            aria-expanded={!!menu}
            className={round}
            onClick={event => setMenu(event.currentTarget)}
          >
            <More size={22} />
          </button>
        </header>
        <EnterStagger id="calendar" ready={width > 0 && (data.main.plan !== null || data.main.failed)} selector=".cal-card, .cal-list .mo-swap-layer" className="min-h-0 flex-1">
          {width > 0 && (
            <MonthCard
              current={current} prev={prev} next={next}
              direction={direction} onPrev={onPrev} onNext={onNext}
              today={today}
              days={data.days}
              specials={specialsByDay}
              systemEvents={linesFor(events.byDay, now)}
              weekStart={weekStart}
              view={view}
              onViewChange={changeView}
              space={bottom - cardTop}
              width={width - 44}
              onPick={onPick}
            >
              <DayList
                day={cursor.selected}
                direction={direction ?? 0}
                today={today}
                state={data.main}
                specials={specialsOn(cursor.selected)}
                events={events.byDay.get(cursor.selected)}
                stale={stale}
                actions={actions}
                onAdd={onNewEvent}
                onRetry={data.reload}
              />
              <UpcomingList
                tasks={data.upcoming}
                specials={nextSpecials}
                events={nextEvents}
                today={today}
                actions={actions}
              />
            </MonthCard>
          )}
        </EnterStagger>
      </main>
      <DayPopover
        anchor={opened?.cell}
        day={opened?.day ?? cursor.selected}
        today={today}
        state={data.popup}
        specials={opened ? specialsOn(opened.day) : []}
        events={opened ? events.byDay.get(opened.day) : undefined}
        stale={stale}
        now={now}
        box={opened ? popoverBox(opened, { width, top: cardTop, bottom }) : undefined}
        onClose={closeOpened}
        onToggleDone={data.toggleDone}
        onOpenDetail={openDetail}
        onOpenSpecial={onOpenSpecial}
        onOpenEvent={onEditTodo}
        onOpenSystem={setOpenedEvent}
      />
      {layer}
      <SystemEventDialog
        event={openedEvent} now={now} source={system} onClose={closeEvent} onChanged={onSystemChanged}
      />
      <MoreMenu
        anchor={menu}
        onClose={() => setMenu(null)}
        onPick={(action) => {
          // 面板关闭时将焦点还给「更多」，菜单项届时已卸载。
          menu?.focus({ preventScroll: true });
          setMenu(null);
          const handler = onMore?.[action];
          if (handler) handler();
          else setPanel(action);
        }}
      />
      <PlaceholderPanel
        title={MORE_ITEMS.find(item => item.key === panel)?.label}
        onClose={() => setPanel(null)}
      />
    </>
  );
}
