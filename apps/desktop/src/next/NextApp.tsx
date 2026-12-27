import "@fontsource-variable/manrope";
import "./tokens.css";
import { useCallback, useMemo, useRef, useState } from "react";
import type { AppSources } from "./api/sources";
import { CalendarPage } from "./calendar";
import { DayCardDialog, daysOn, DaysPage, DaysStrip, useDays, type DayView } from "./days";
import { isMobileUserAgent, switchShell } from "./entry";
import HomePage from "./home/HomePage";
import { useClock } from "./home/useClock";
import { localDay } from "./model/day";
import { MotionRoot, PageStack, PageSwitch } from "./motion";
import { SettingsPage, applyAccent, readPreferences } from "./settings";
import { goBack, useBack } from "./shell/back";
import BottomNav from "./shell/BottomNav";
import Notice from "./shell/Notice";
import { PAGES, type PageKey } from "./shell/pages";
import type { AssistantSlot } from "./shell/slots";
import { dayDeleteQuestion, useSheets } from "./shell/useSheets";
import { StatsPage } from "./stats";
import TodoPage from "./todo/TodoPage";

const order = PAGES.map(({ key }) => key);

// 放在首次渲染之前，换过主题色的人启动时不会先闪一下绿色
applyAccent();
window.__aioBack = goBack;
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

  // 左边缘右滑和子页自己的返回按钮做同一件事：正在选择时先退出选择
  const daysBack = useRef<() => void>();
  // 安卓返回键：子页先关，再回总览，在总览上才退到后台
  useBack(page !== "home", () => setPage("home"));
  useBack(allDays, () => daysBack.current?.());

  function renderPage(key: PageKey) {
    switch (key) {
      case "home":
        return (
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
        );
      case "todo":
        return (
          <TodoPage
            source={sources.todo}
            active={page === "todo"}
            refreshKey={refreshKey}
            onNewTodo={sheets.newTodo}
            onEditTodo={sheets.editTodo}
            onPicking={setPicking}
          />
        );
      case "calendar":
        return (
          <CalendarPage
            source={sources.todo}
            specials={specials}
            weekStart={weekStart}
            refreshKey={refreshKey}
            onNewEvent={sheets.newEvent}
            onEditTodo={sheets.editTodo}
            onOpenSpecial={openSpecial}
          />
        );
      case "stats":
        return (
          <StatsPage source={sources.stats} weekStart={weekStart} refreshKey={refreshKey} />
        );
      case "settings":
        return (
          <SettingsPage
            source={sources.settings}
            modelSource={sources.model}
            onSubpage={setModelOpen}
            onOpenClassic={openClassic}
            onSynced={onDataChanged}
          />
        );
    }
  }

  return (
    <MotionRoot data-next-shell className="nx relative mx-auto h-dvh w-full max-w-[480px] overflow-hidden">
      <PageStack
        className="nx z-30"
        open={allDays}
        onBack={() => daysBack.current?.()}
        base={
          <>
            <PageSwitch page={page} order={order} keepAlive={["home"]} render={renderPage} />
            <BottomNav page={page} onNavigate={setPage} />
          </>
        }
      >
        <DaysPage
          model={days}
          backRef={daysBack}
          onBack={() => setAllDays(false)}
          onNewDay={sheets.newDay}
          onEditDay={editDay}
          onConfirmDelete={(ids) => sheets.confirm(dayDeleteQuestion(ids.length))}
        />
      </PageStack>
      <DayCardDialog
        view={cardView ?? null}
        onClose={closeCard}
        onEdit={() => {
          closeCard();
          if (cardView) editDay(cardView.day.id);
        }}
      />
      {sheets.layer}
      {assistant?.({
        page,
        navigate,
        onDataChanged,
        orb: !allDays && !modelOpen && !sheets.open && !(page === "todo" && picking),
      })}
      <Notice />
    </MotionRoot>
  );
}
