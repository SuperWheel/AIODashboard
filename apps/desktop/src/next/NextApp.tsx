import "@fontsource-variable/manrope";
import "./tokens.css";
import { useCallback, useState } from "react";
import type { TodoSource } from "./api/source";
import { CalendarPage, createDemoCalendar, DEMO_TODAY } from "./calendar";
import { isMobileUserAgent, switchShell } from "./entry";
import HomePage from "./home/HomePage";
import BottomNav from "./shell/BottomNav";
import Notice, { showNotice } from "./shell/Notice";
import PlaceholderPage from "./shell/PlaceholderPage";
import { PAGES, type PageKey } from "./shell/pages";
import type { AssistantSlot } from "./shell/slots";
import TodoPage from "./todo/TodoPage";

// 后端接上之前日历只有示例数据，合并时换成真实来源并去掉固定的今天
const calendarSource = createDemoCalendar();
const calendarStub = () => showNotice("日历现在是示例数据，这一步合并后接上");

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
      <div hidden={page !== "todo"}>
        <TodoPage source={source} active={page === "todo"} refreshKey={refreshKey} />
      </div>
      {page === "calendar" && (
        <CalendarPage
          source={calendarSource}
          today={DEMO_TODAY}
          refreshKey={refreshKey}
          onNewEvent={calendarStub}
          onOpenDetail={calendarStub}
          onDeleteTodo={calendarStub}
        />
      )}
      {(page === "stats" || page === "settings") && (
        <PlaceholderPage title={PAGES.find((p) => p.key === page)!.label}>
          {page === "settings" && !isMobileUserAgent(navigator.userAgent) && (
            <button
              type="button"
              onClick={() => switchShell("classic")}
              className="nx-btn-quiet mt-1 h-11 rounded-[22px] px-4 text-[15px] font-semibold"
            >
              回到经典界面
            </button>
          )}
        </PlaceholderPage>
      )}
      <BottomNav page={page} onNavigate={setPage} />
      {assistant?.({ page, navigate: setPage, onDataChanged })}
      <Notice />
    </div>
  );
}
