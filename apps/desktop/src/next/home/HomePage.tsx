import { useCallback, useEffect, useMemo, useState } from "react";
import type { TodoSource } from "../api/source";
import { localDay } from "../model/day";
import { summarize } from "../model/tasks";
import type { TaskItem } from "../model/types";
import Hero from "./Hero";
import TaskDetailDialog from "./TaskDetailDialog";
import TodayCard from "./TodayCard";
import { useClock } from "./useClock";
import { useHomeData } from "./useHomeData";

function findTask(tasks: TaskItem[] | null, id: string | null): TaskItem | null {
  if (!tasks || !id) return null;
  for (const task of tasks) {
    if (task.id === id) return task;
    const child = task.children.find((c) => c.id === id);
    if (child) return child;
  }
  return null;
}

export default function HomePage({
  source,
  active,
  refreshKey,
  onOpenTodo,
}: {
  source: TodoSource;
  active: boolean;
  refreshKey: number;
  onOpenTodo: () => void;
}) {
  const now = useClock();
  const today = localDay(now);
  const { tasks, heatmap, failed, reload, toggleDone } = useHomeData(
    source,
    today,
    active,
    refreshKey,
  );
  const summary = useMemo(() => (tasks ? summarize(tasks) : null), [tasks]);

  // 只记 id：弹窗里勾选之后，标题旁的状态要跟着列表一起变
  const [detailId, setDetailId] = useState<string | null>(null);
  const detail = findTask(tasks, detailId);
  // 任务被移走后要忘掉它，否则移回来时弹窗会自己再打开
  const lost = detailId !== null && !detail;
  useEffect(() => {
    if (lost) setDetailId(null);
  }, [lost]);
  const openDetail = useCallback((task: TaskItem) => setDetailId(task.id), []);
  const closeDetail = useCallback(() => setDetailId(null), []);
  const loadDetail = useCallback((id: string) => source.show(id), [source]);
  const loadImage = useCallback((sha256: string) => source.readImage(sha256), [source]);

  return (
    <>
      <main className="nx-scroll absolute inset-0 box-border flex flex-col gap-[18px] overflow-y-auto overscroll-contain px-[22px] pb-[calc(var(--nx-nav-h)+24px)] pt-[var(--nx-top)]">
        <Hero now={now} summary={summary} heatmap={heatmap} />
        <TodayCard
          tasks={tasks}
          summary={summary}
          failed={failed}
          onRetry={reload}
          onOpenTodo={onOpenTodo}
          onToggleDone={toggleDone}
          onOpenDetail={openDetail}
        />
      </main>
      {detail && (
        <TaskDetailDialog
          task={detail}
          today={today}
          loadDetail={loadDetail}
          loadImage={loadImage}
          onToggleDone={toggleDone}
          onClose={closeDetail}
        />
      )}
    </>
  );
}
