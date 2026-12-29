import { useMemo, useState } from "react";
import { foldTasks } from "../model/groups";
import type { TaskItem } from "../model/types";
import { ChevronTurn, FlipList, FoldMore, Presence } from "../motion";
import type { SwipeRows } from "../todo/useSwipeDelete";
import GroupCard, { ProgressBadge } from "./GroupCard";
import { ChevronDown, ChevronRight } from "./icons";
import TaskCard from "./TaskCard";
import { useExpanded } from "./useExpanded";
import { useTaskPositions } from "./useTaskPositions";

export default function TodayCard({
  tasks,
  today,
  summary,
  failed,
  onRetry,
  onOpenTodo,
  onToggleDone,
  onOpenDetail,
  onOpenEvent,
  swipe,
  swipeOpenId,
}: {
  tasks: TaskItem[] | null;
  today: string;
  summary: { total: number; done: number } | null;
  failed: boolean;
  onRetry: () => void;
  onOpenTodo: () => void;
  onToggleDone: (id: string, done: boolean) => void;
  onOpenDetail: (task: TaskItem) => void;
  /** 点一下日程行 */
  onOpenEvent?: (id: string) => void;
  swipe: SwipeRows;
  swipeOpenId: string | null;
}) {
  const [expanded, onToggleExpand] = useExpanded();
  const [showAll, setShowAll] = useState(false);
  const groups = useMemo(() => {
    const all = tasks ?? [];
    const { shown } = foldTasks(all);
    return [shown, all.slice(shown.length)];
  }, [tasks]);
  const [shown, rest] = useTaskPositions(groups);

  const card = (task: TaskItem) => (
    <TaskCard
      key={task.id}
      task={task}
      today={today}
      expanded={expanded.has(task.id)}
      onToggleExpand={onToggleExpand}
      onToggleDone={onToggleDone}
      onOpenDetail={onOpenDetail}
      onOpenEvent={onOpenEvent}
      swipe={swipe}
      swipeOpen={swipeOpenId === task.id}
    />
  );

  return (
    <GroupCard
      title="今天"
      badge={summary && summary.total > 0 && (
        <ProgressBadge done={summary.done} total={summary.total} />
      )}
      action={
        <button
          type="button"
          data-press="icon"
          aria-label="查看今天的全部待办"
          onClick={onOpenTodo}
          className="-my-1 flex size-11 flex-none items-center justify-center text-[var(--nx-ink-3)]"
        >
          <ChevronRight size={20} />
        </button>
      }
    >
      {tasks && (
        <FlipList gap={8} className="[&:not(:empty)]:pt-2">{shown.map(card)}</FlipList>
      )}
      {rest.length > 0 && (
        <FoldMore
          className="mt-2"
          expanded={showAll}
          onToggle={() => setShowAll(!showAll)}
          hiddenCount={rest.length}
          renderPill={(open, count) => (
            <span className="mo-fold-pill">
              <span className="sr-only">
                {open ? `收起，只显示前 ${shown.length} 项` : `展示更多，还有 ${count} 项`}
              </span>
              <span className="mo-fold-labels" aria-hidden="true">
                <span aria-hidden={open}>展示更多<span className="mo-fold-count nx-num">{count}</span></span>
                <span aria-hidden={!open}>收起</span>
              </span>
              <ChevronTurn open={open}><ChevronDown size={16} /></ChevronTurn>
            </span>
          )}
        >
          <FlipList gap={8}>{rest.map(card)}</FlipList>
        </FoldMore>
      )}
      <Presence open={tasks?.length === 0} as="p"
        className="m-0 px-2 pt-2 pb-3 text-[15px] leading-[1.6] text-[var(--nx-ink-3)]">
        今天还没有待办。
      </Presence>
      <Presence open={!tasks && failed}>
        <LoadFailed onRetry={onRetry}>没有读到今天的待办。</LoadFailed>
      </Presence>
    </GroupCard>
  );
}

export function LoadFailed({ onRetry, children }: { onRetry: () => void; children: string }) {
  return (
    <div className="flex items-center gap-1 px-2 pt-1 pb-2 text-[15px] text-[var(--nx-ink-3)]">
      <span>{children}</span>
      <button type="button" data-press="button" onClick={onRetry} className="h-11 px-2 font-semibold text-[var(--aci)]">
        重试
      </button>
    </div>
  );
}
