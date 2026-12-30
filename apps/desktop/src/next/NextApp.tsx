import "@fontsource-variable/manrope";
import "./tokens.css";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { AppSources } from "./api/sources";
import { GlassScene } from "./assistant/GlassVeil";
import { CalendarPage } from "./calendar";
import { DayCardDialog, daysOn, DaysPage, DaysStrip, useDays, type DayView } from "./days";
import { isMobileUserAgent, switchShell } from "./entry";
import HomePage from "./home/HomePage";
import { useClock } from "./home/useClock";
import { useLinks } from "./links";
import { localDay } from "./model/day";
import { MotionRoot, PageStack, PageSwitch } from "./motion";
import { SettingsPage, applyAccent } from "./settings";
import { goBack, useBack } from "./shell/back";
import BottomNav from "./shell/BottomNav";
import { watchKeyboard } from "./shell/keyboard";
import Notice from "./shell/Notice";
import { PAGES, type PageKey } from "./shell/pages";
import type { AssistantSlot, AssistantSlotProps } from "./shell/slots";
import { dayDeleteQuestion, useSheets } from "./shell/useSheets";
import { StatsPage } from "./stats";
import { watchForeground } from "./sync/autoSync";
import ReminderAsk from "./system/ReminderAsk";
import { exportingOf } from "./system/exporting";
import { useExportWatch } from "./system/exportWatch";
import { createOriginals, OriginalsContext } from "./system/originals";
import { useReminderWatch } from "./system/reminders";
import TodoPage from "./todo/TodoPage";

const order = PAGES.map(({ key }) => key);

// 放在首次渲染之前，换过主题色的人启动时不会先闪一下绿色
applyAccent();
window.__aioBack = goBack;
const openClassic = isMobileUserAgent(navigator.userAgent)
  ? undefined
  : () => switchShell("classic");

function AssistantLayer({ assistant: Assistant, open, ...props }: AssistantSlotProps & {
  assistant: AssistantSlot;
  open: ReturnType<typeof useSheets>["open"];
}) {
  const sheetOpen = useSyncExternalStore(open.subscribe, open.getSnapshot, open.getSnapshot);
  return <Assistant {...props} orb={props.orb && !sheetOpen} />;
}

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
  const [settingOpen, setSettingOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const onDataChanged = useCallback(() => setRefreshKey((k) => k + 1), []);
  useLayoutEffect(watchKeyboard, []);

  useEffect(() => {
    const { sync } = sources;
    if (!sync) return;
    const unsubscribe = sync.onChanged(onDataChanged);
    const unwatch = watchForeground(sync);
    return () => {
      unwatch();
      unsubscribe();
    };
  }, [sources, onDataChanged]);

  // 助手也能改设置：启动时、它写入或撤销之后都从后端取一次。没有后端时用本机存的
  const pullPreferences = useCallback(async () => {
    try {
      const before = JSON.stringify(sources.settings.readPreferences());
      const next = await sources.settings.pullPreferences();
      applyAccent(next.accent);
      if (JSON.stringify(next) !== before) onDataChanged();
    } catch (e) {
      console.error("[next] 读取设置失败", e);
    }
  }, [sources.settings, onDataChanged]);
  useEffect(() => void pullPreferences(), [pullPreferences]);
  const onAssistantChanged = useCallback(() => {
    // 示例设置改在本机内存里，读之前就变了
    applyAccent(sources.settings.readPreferences().accent);
    onDataChanged();
    sources.sync?.noteWrite();
    void pullPreferences();
  }, [sources, onDataChanged, pullPreferences]);

  const today = localDay(useClock());
  // 在设置页改完，切到别的页面时重新读一次
  const weekStart = sources.settings.readPreferences().week_start;
  const days = useDays(sources.days, today, refreshKey);
  const specials = useMemo(() => days.all.map((view) => view.day), [days.all]);
  const originals = useMemo(() => createOriginals(sources.system), [sources.system]);
  const sheets = useSheets(sources, originals, onDataChanged);

  // 贺卡只记「哪个、哪一次」，内容每次从最新的列表里取；on 缺省是离今天最近的一次
  const [card, setCard] = useState<{ id: string; on?: string } | null>(null);
  const cardViews = card?.on ? daysOn(specials, card.on, today) : days.all;
  const cardView = card && cardViews.find((view) => view.day.id === card.id);
  const closeCard = useCallback(() => setCard(null), []);
  const openDay = useCallback((id: string) => setCard({ id }), []);

  const navigate = useCallback((next: PageKey) => {
    setAllDays(false);
    setCard(null);
    setPage(next);
  }, []);
  const links = useLinks(sources.todo, {
    today,
    navigate,
    openAllDays: useCallback(() => setAllDays(true), []),
    openDay: useCallback((id: string) => {
      if (!specials.some((d) => d.id === id)) return false;
      setCard({ id });
      return true;
    }, [specials]),
    sheets,
    onSaved: onDataChanged,
  });
  useReminderWatch(sources.system, days.status === "ready", links.open);
  const { open: openLink } = links;
  useExportWatch(sources.system, onDataChanged, useCallback(() => void openLink("aiolist://settings/calendar"), [openLink]));
  const { focus, clearFocus } = links;
  // 用户自己换页就忘掉上次跳转停在哪里，否则再回来又会跳过去
  const goTo = useCallback((next: PageKey) => {
    clearFocus();
    setPage(next);
  }, [clearFocus]);
  const onOpenTodo = useCallback(() => goTo("todo"), [goTo]);
  const openSpecial = useCallback((view: DayView) => setCard({ id: view.day.id, on: view.on }), []);
  const editDay = (id: string) => {
    const day = specials.find((d) => d.id === id);
    if (day) sheets.editDay(day);
  };

  // 左边缘右滑和子页自己的返回按钮做同一件事：正在选择时先退出选择
  const daysBack = useRef<() => void>();
  // 安卓返回键：子页先关，再回总览，在总览上才退到后台
  useBack(page !== "home", () => goTo("home"));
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
            focus={focus?.to === "todo" ? focus : null}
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
            system={sources.system}
            onSystemChanged={exportingOf(sources.system).dataChanged}
            weekStart={weekStart}
            refreshKey={refreshKey}
            focus={focus?.to === "calendar" ? focus : null}
            onNewEvent={sheets.newEvent}
            onEditTodo={sheets.editTodo}
            onOpenSpecial={openSpecial}
          />
        );
      case "stats":
        return (
          <StatsPage
            source={sources.stats}
            weekStart={weekStart}
            refreshKey={refreshKey}
            focus={focus?.to === "stats" ? focus : null}
          />
        );
      case "settings":
        return (
          <SettingsPage
            source={sources.settings}
            modelSource={sources.model}
            systemSource={sources.system}
            refreshKey={refreshKey}
            focus={focus?.to === "settings" ? focus : null}
            onSubpage={setSettingOpen}
            onOpenClassic={openClassic}
            onSynced={onDataChanged}
          />
        );
    }
  }

  const pages = (
    <PageStack
      className="nx z-30"
      open={allDays}
      onBack={() => daysBack.current?.()}
      base={
        <>
          <PageSwitch page={page} order={order} keepAlive={["home"]} render={renderPage} />
          <BottomNav page={page} onNavigate={goTo} />
        </>
      }
    >
      <DaysPage
        model={days}
        backRef={daysBack}
        onBack={() => setAllDays(false)}
        onNewDay={sheets.newDay}
        onEditDay={editDay}
        onConfirmDelete={async (ids) => {
          const { detail, after } = await originals.checkDays(specials.filter((day) => ids.includes(day.id)));
          return await sheets.confirm(dayDeleteQuestion(ids.length), detail) && after;
        }}
      />
    </PageStack>
  );

  return (
    <OriginalsContext.Provider value={originals}>
      <MotionRoot data-next-shell className="nx relative mx-auto h-dvh w-full max-w-[480px] overflow-hidden">
        <GlassScene background={pages} themed>
          <DayCardDialog
            view={cardView ?? null}
            onClose={closeCard}
            onEdit={() => {
              closeCard();
              if (cardView) editDay(cardView.day.id);
            }}
          />
          {links.layer}
          {sheets.layer}
          <ReminderAsk />
          {assistant && (
            <AssistantLayer
              assistant={assistant}
              open={sheets.open}
              openLink={links.open}
              onDataChanged={onAssistantChanged}
              holdToTalk={() => sources.settings.readPreferences().hold_to_talk}
              orb={!allDays && !settingOpen && !(page === "todo" && picking)}
            />
          )}
          <Notice />
        </GlassScene>
      </MotionRoot>
    </OriginalsContext.Provider>
  );
}
