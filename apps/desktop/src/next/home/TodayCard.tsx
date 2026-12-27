import { useState } from "react";
import { foldTasks } from "../model/groups";
import type { TaskItem } from "../model/types";
import type { SwipeRows } from "../todo/useSwipeDelete";
import FoldButton from "./FoldButton";
import GroupCard, { ProgressBadge } from "./GroupCard";
import { ChevronDown, ChevronRight, ChevronUp } from "./icons";
import TaskCard from "./TaskCard";
import { useExpanded } from "./useExpanded";

/** 从实到虚：上面看得清，往下化开 */
const PEEK_FADE = "linear-gradient(180deg, #000 0%, rgb(0 0 0 / 0.55) 38%, transparent 100%)";
const PEEK_BLUR = "linear-gradient(180deg, transparent 0%, #000 55%)";

export default function TodayCard({
  tasks,
  today,
  summary,
  failed,
  onRetry,
  onOpenTodo,
  onToggleDone,
  onOpenDetail,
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
  swipe: SwipeRows;
  swipeOpenId: string | null;
}) {
  const [expanded, onToggleExpand] = useExpanded();
  const [showAll, setShowAll] = useState(false);
  const { shown, peek, hidden } = foldTasks(tasks ?? []);

  const card = (task: TaskItem) => (
    <TaskCard
      key={task.id}
      task={task}
      today={today}
      expanded={expanded.has(task.id)}
      onToggleExpand={onToggleExpand}
      onToggleDone={onToggleDone}
      onOpenDetail={onOpenDetail}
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
          aria-label="查看今天的全部待办"
          onClick={onOpenTodo}
          className="-my-1 flex size-11 flex-none items-center justify-center text-[var(--nx-ink-3)]"
        >
          <ChevronRight size={20} />
        </button>
      }
    >
      {tasks && tasks.length > 0 && (
        <div className="flex flex-col gap-2 pt-2">
          {(showAll ? tasks : shown).map(card)}
          {peek && !showAll && (
            <div className="relative mb-[-4px] h-[74px]">
              {/* 露半截的这条只是预告，点不到也读不到 */}
              <div
                ref={(element) => element?.setAttribute("inert", "")}
                aria-hidden="true"
                className="absolute inset-x-0 top-0 h-[58px] overflow-hidden rounded-t-[14px]"
                style={{ maskImage: PEEK_FADE, WebkitMaskImage: PEEK_FADE }}
              >
                {card(peek)}
                <span
                  className="absolute inset-0 backdrop-blur-[3px]"
                  style={{ maskImage: PEEK_BLUR, WebkitMaskImage: PEEK_BLUR }}
                />
              </div>
              <FoldButton
                label={`展示更多，还有 ${hidden} 项`}
                expanded={false}
                onClick={() => setShowAll(true)}
                className="absolute bottom-0 left-1/2 -translate-x-1/2"
              >
                展示更多
                <span className="nx-num inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[9px] bg-[rgb(20_24_33/0.07)] px-[5px] text-[11px] font-bold text-[var(--nx-ink-2)]">
                  {hidden}
                </span>
                <ChevronDown size={16} />
              </FoldButton>
            </div>
          )}
          {peek && showAll && (
            <FoldButton
              label={`收起，只显示前 ${shown.length} 项`}
              expanded
              onClick={() => setShowAll(false)}
              className="-mt-[2px] -mb-[4px] self-center"
            >
              收起
              <ChevronUp size={16} />
            </FoldButton>
          )}
        </div>
      )}
      {tasks?.length === 0 && (
        <p className="m-0 px-2 pt-2 pb-3 text-[15px] leading-[1.6] text-[var(--nx-ink-3)]">
          今天还没有待办。
        </p>
      )}
      {!tasks && failed && <LoadFailed onRetry={onRetry}>没有读到今天的待办。</LoadFailed>}
    </GroupCard>
  );
}

export function LoadFailed({ onRetry, children }: { onRetry: () => void; children: string }) {
  return (
    <div className="flex items-center gap-1 px-2 pt-1 pb-2 text-[15px] text-[var(--nx-ink-3)]">
      <span>{children}</span>
      <button type="button" onClick={onRetry} className="h-11 px-2 font-semibold text-[var(--aci)]">
        重试
      </button>
    </div>
  );
}
