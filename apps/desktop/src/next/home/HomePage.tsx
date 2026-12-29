import { useMemo, type ReactNode } from "react";
import type { TodoSource } from "../api/source";
import { localDay, type WeekStart } from "../model/day";
import { summarize } from "../model/tasks";
import { EnterStagger } from "../motion";
import { useTaskLayer } from "../todo/useTaskLayer";
import Hero from "./Hero";
import TodayCard from "./TodayCard";
import { useClock } from "./useClock";
import { useHomeData } from "./useHomeData";

export default function HomePage({
  source,
  active,
  refreshKey,
  onOpenTodo,
  onEditTodo,
  daysStrip,
  weekStart,
}: {
  source: TodoSource;
  active: boolean;
  refreshKey: number;
  onOpenTodo: () => void;
  /** 点日程行，或详情里点「编辑」。不传时日程行点了没反应，按钮不可用 */
  onEditTodo?: (id: string) => void;
  /** 热力图和「今天」之间的特殊日那一排，间距由这一页给 */
  daysStrip?: ReactNode;
  weekStart: WeekStart;
}) {
  const now = useClock();
  const today = localDay(now);
  const { heatmap, ...list } = useHomeData(source, today, active, refreshKey, weekStart);
  const { tasks } = list;
  const summary = useMemo(() => (tasks ? summarize(tasks) : null), [tasks]);
  const { openDetail, swipe, swipeOpenId, layer } = useTaskLayer({ source, today, list, onEditTodo });

  return (
    <>
      <main className="nx-scroll absolute inset-0 box-border flex flex-col gap-[18px] overflow-y-auto overscroll-contain scroll-pt-[calc(var(--nx-top)+48px)] px-[22px] pb-[calc(var(--nx-nav-h)+24px)]">
        <Hero now={now} summary={summary} heatmap={heatmap} />
        <EnterStagger
          id="home"
          ready={active && tasks !== null}
          className="contents"
          selector=".nx-day, .nx-day-round, :scope > .nx-glass"
        >
          {daysStrip}
          <TodayCard
            tasks={tasks}
            today={today}
            summary={summary}
            failed={list.failed}
            onRetry={list.reload}
            onOpenTodo={onOpenTodo}
            onToggleDone={list.toggleDone}
            onOpenDetail={openDetail}
            onOpenEvent={onEditTodo}
            swipe={swipe}
            swipeOpenId={swipeOpenId}
          />
        </EnterStagger>
      </main>
      {layer}
    </>
  );
}
