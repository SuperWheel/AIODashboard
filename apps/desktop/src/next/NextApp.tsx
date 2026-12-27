import "@fontsource-variable/manrope";
import "./tokens.css";
import { useCallback, useState } from "react";
import type { TodoSource } from "./api/source";
import { isMobileUserAgent, switchShell } from "./entry";
import HomePage from "./home/HomePage";
import BottomNav from "./shell/BottomNav";
import Notice from "./shell/Notice";
import PlaceholderPage from "./shell/PlaceholderPage";
import { PAGES, type PageKey } from "./shell/pages";
import type { AssistantSlot } from "./shell/slots";
import { SettingsPage, applyAccent, defaultSettingsSource, readPreferences } from "./settings";
import { StatsPage, sampleStatsSource } from "./stats";

// 放在首次渲染之前，换过主题色的人启动时不会先闪一下绿色
applyAccent();
const settingsSource = defaultSettingsSource();
const openClassic = isMobileUserAgent(navigator.userAgent)
  ? undefined
  : () => switchShell("classic");

export default function NextApp({
  source,
  assistant,
}: {
  source: TodoSource;
  assistant?: AssistantSlot;
}) {
  const [page, setPage] = useState<PageKey>("home");
  const [refreshKey, setRefreshKey] = useState(0);
  const onDataChanged = useCallback(() => setRefreshKey((k) => k + 1), []);
  const onOpenTodo = useCallback(() => setPage("todo"), []);

  return (
    <div className="nx relative mx-auto h-dvh w-full max-w-[480px] overflow-hidden">
      {/* 总览一直挂着：切走再回来保留滚动位置和展开状态，也不会闪空白 */}
      <div hidden={page !== "home"}>
        <HomePage
          source={source}
          active={page === "home"}
          refreshKey={refreshKey}
          onOpenTodo={onOpenTodo}
        />
      </div>
      {(page === "todo" || page === "calendar") && (
        <PlaceholderPage title={PAGES.find((p) => p.key === page)!.label} />
      )}
      {page === "stats" && (
        <StatsPage
          source={sampleStatsSource}
          weekStart={readPreferences().week_start}
          refreshKey={refreshKey}
        />
      )}
      {page === "settings" && (
        <SettingsPage source={settingsSource} onOpenClassic={openClassic} onSynced={onDataChanged} />
      )}
      <BottomNav page={page} onNavigate={setPage} />
      {assistant?.({ page, navigate: setPage, onDataChanged })}
      <Notice />
    </div>
  );
}
