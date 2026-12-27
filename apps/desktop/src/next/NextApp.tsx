import "@fontsource-variable/manrope";
import "./tokens.css";
import { useCallback, useMemo, useState } from "react";
import type { AppSources } from "./api/sources";
import { CalendarPage } from "./calendar";
import { DayCardDialog, daysOn, DaysPage, DaysStrip, useDays, type DayView } from "./days";
import { isMobileUserAgent, switchShell } from "./entry";
import HomePage from "./home/HomePage";
import { useClock } from "./home/useClock";
import { localDay } from "./model/day";
import { SettingsPage, applyAccent, readPreferences } from "./settings";
import BottomNav from "./shell/BottomNav";
import Notice from "./shell/Notice";
import type { PageKey } from "./shell/pages";
import type { AssistantSlot } from "./shell/slots";
import { dayDeleteQuestion, useSheets } from "./shell/useSheets";
import { StatsPage } from "./stats";
import TodoPage from "./todo/TodoPage";

// 放在首次渲染之前，换过主题色的人启动时不会先闪一下绿色
applyAccent();
const openClassic = isMobileUserAgent(navigator.userAgent)
  ? undefined
  : () => switchShell("classic");

export default function NextApp({
  sources,
  assistant,
}: {
  sources: AppSources;
  assistant?: AssistantSlot;
}) {
  const [page, setPage] = useState<PageKey>("home");
  const [allDays, setAllDays] = useState(false);
  const [picking, setPicking] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const onDataChanged = useCallback(() => setRefreshKey((k) => k + 1), []);
  const onOpenTodo = useCallback(() => setPage("todo"), []);
  const navigate = useCallback((next: PageKey) => {
    setAllDays(false);
    setPage(next);
  }, []);

  const today = localDay(useClock());
  // 在设置页改完，切到别的页面时重新读一次
  const weekStart = readPreferences().week_start;
  const days = useDays(sources.days, today, refreshKey);
  const specials = useMemo(() => days.all.map((view) => view.day), [days.all]);
  const sheets = useSheets(sources, onDataChanged);

  // 贺卡只记「哪个、哪一次」，内容每次从最新的列表里取；on 缺省是离今天最近的一次
  const [card, setCard] = useState<{ id: string; on?: string } | null>(null);
  const cardViews = card?.on ? daysOn(specials, card.on, today) : days.all;
  const cardView = card && cardViews.find((view) => view.day.id === card.id);
  const closeCard = useCallback(() => setCard(null), []);
  const openDay = useCallback((id: string) => setCard({ id }), []);
  const openSpecial = useCallback((view: DayView) => setCard({ id: view.day.id, on: view.on }), []);
  const editDay = (id: string) => {
    const day = specials.find((d) => d.id === id);
    if (day) sheets.editDay(day);
  };

  return (
    <div className="nx relative mx-auto h-dvh w-full max-w-[480px] overflow-hidden">
      {/* 总览和待办一直挂着：切走再回来保留滚动位置和展开状态，也不会闪空白 */}
      <div hidden={page !== "home"}>
        <HomePage
          source={sources.todo}
          active={page === "home"}
          refreshKey={refreshKey}
          weekStart={weekStart}
          onOpenTodo={onOpenTodo}
          onEditTodo={sheets.editTodo}
          daysStrip={
            days.status !== "loading" && (
              <DaysStrip days={days.home} onOpenDay={openDay} onOpenAll={() => setAllDays(true)} />
            )
          }
        />
      </div>
      <div hidden={page !== "todo"}>
        <TodoPage
          source={sources.todo}
          active={page === "todo"}
          refreshKey={refreshKey}
          onNewTodo={sheets.newTodo}
          onEditTodo={sheets.editTodo}
          onPicking={setPicking}
        />
      </div>
      {page === "calendar" && (
        <CalendarPage
          source={sources.todo}
          specials={specials}
          weekStart={weekStart}
          refreshKey={refreshKey}
          onNewEvent={sheets.newEvent}
          onEditTodo={sheets.editTodo}
          onOpenSpecial={openSpecial}
        />
      )}
      {page === "stats" && (
        <StatsPage source={sources.stats} weekStart={weekStart} refreshKey={refreshKey} />
      )}
      {page === "settings" && (
        <SettingsPage
          source={sources.settings}
          modelSource={sources.model}
          onSubpage={setModelOpen}
          onOpenClassic={openClassic}
          onSynced={onDataChanged}
        />
      )}
      <BottomNav page={page} onNavigate={setPage} />
      {allDays && (
        <DaysPage
          model={days}
          onBack={() => setAllDays(false)}
          onNewDay={sheets.newDay}
          onEditDay={editDay}
          onConfirmDelete={(ids) => sheets.confirm(dayDeleteQuestion(ids.length))}
        />
      )}
      {cardView && (
        <DayCardDialog
          view={cardView}
          onClose={closeCard}
          onEdit={() => {
            closeCard();
            editDay(cardView.day.id);
          }}
        />
      )}
      {sheets.layer}
      {assistant?.({
        page,
        navigate,
        onDataChanged,
        orb: !allDays && !modelOpen && !sheets.open && !(page === "todo" && picking),
      })}
      <Notice />
    </div>
  );
}
