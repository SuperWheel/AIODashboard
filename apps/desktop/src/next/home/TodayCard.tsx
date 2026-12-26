import { useCallback, useState } from "react";
import type { TaskItem } from "../model/types";
import TaskCard from "./TaskCard";

export default function TodayCard({
  tasks,
  summary,
  failed,
  onRetry,
  onOpenTodo,
  onToggleDone,
  onOpenDetail,
}: {
  tasks: TaskItem[] | null;
  summary: { total: number; done: number } | null;
  failed: boolean;
  onRetry: () => void;
  onOpenTodo: () => void;
  onToggleDone: (id: string, done: boolean) => void;
  onOpenDetail: (task: TaskItem) => void;
}) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const onToggleExpand = useCallback((id: string) => {
    setExpanded((cur) => {
      const next = new Set(cur);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }, []);

  return (
    <section className="nx-glass flex flex-none flex-col rounded-[28px] p-[10px]">
      <div className="flex min-h-9 items-center gap-2 pl-2">
        <h2 className="m-0 text-[19px] font-bold leading-[1.2]">今天</h2>
        {summary && summary.total > 0 && (
          <span
            aria-label={`已完成 ${summary.done} 件，共 ${summary.total} 件`}
            className="nx-num box-border inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-[11px] bg-[rgb(20_24_33/0.06)] px-[7px] text-[12px] font-bold"
          >
            <span className="text-[var(--aci)]">{summary.done}</span>
            <span className="px-px text-[var(--nx-ink-3)]">/</span>
            {summary.total}
          </span>
        )}
        <span className="flex-1" />
        <button
          type="button"
          aria-label="查看今天的全部待办"
          onClick={onOpenTodo}
          className="-my-1 flex size-11 flex-none items-center justify-center text-[var(--nx-ink-3)]"
        >
          <svg
            aria-hidden="true"
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M9 6l6 6-6 6" />
          </svg>
        </button>
      </div>
      {tasks && tasks.length > 0 && (
        <div className="flex flex-col gap-2 pt-2">
          {tasks.map((task) => (
            <TaskCard
              key={task.id}
              task={task}
              expanded={expanded.has(task.id)}
              onToggleExpand={onToggleExpand}
              onToggleDone={onToggleDone}
              onOpenDetail={onOpenDetail}
            />
          ))}
        </div>
      )}
      {tasks?.length === 0 && (
        <p className="m-0 px-2 pb-3 pt-2 text-[15px] leading-[1.6] text-[var(--nx-ink-3)]">
          今天还没有待办。
        </p>
      )}
      {!tasks && failed && (
        <div className="flex items-center gap-1 px-2 pb-2 pt-1 text-[15px] text-[var(--nx-ink-3)]">
          <span>没有读到今天的待办。</span>
          <button
            type="button"
            onClick={onRetry}
            className="h-11 px-2 font-semibold text-[var(--aci)]"
          >
            重试
          </button>
        </div>
      )}
    </section>
  );
}
