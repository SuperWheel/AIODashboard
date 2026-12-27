import { useCallback, useEffect, useState, type ReactNode } from "react";
import TaskCard from "../home/TaskCard";
import { summarize } from "../model/tasks";
import type { TaskItem } from "../model/types";
import { dayTitle } from "./dates";
import { PlusSmall } from "./icons";
import SpecialRow from "./SpecialRow";
import SwipeRow from "./SwipeRow";
import type { UpcomingItem } from "./types";
import type { PlanState } from "./useCalendar";

export interface RowActions {
  onToggleDone: (id: string, done: boolean) => void;
  onOpenDetail: (id: string) => void;
  onDeleteTodo: (id: string) => void;
  onOpenSpecial?: (id: string) => void;
}

/** 「4/6」：完成数用主题色 */
export function CountBadge({ done, total }: { done?: number; total: number }) {
  return (
    <span className="nx-num box-border inline-flex h-[22px] min-w-[22px] flex-none items-center justify-center rounded-[11px] bg-[rgb(20_24_33/0.06)] px-[7px] text-[12px] font-bold">
      {done !== undefined && (
        <>
          <span className="text-[var(--aci)]">{done}</span>
          <span className="px-px text-[var(--nx-ink-3)]">/</span>
        </>
      )}
      {total}
    </span>
  );
}

function Card({ title, badge, children }: { title: string; badge: ReactNode; children: ReactNode }) {
  return (
    <section className="nx-glass flex flex-none flex-col rounded-[28px] p-[10px]">
      <div className="flex min-h-9 items-center gap-2 pl-2">
        <h2 className="m-0 text-[19px] font-bold leading-[1.2]">{title}</h2>
        {badge}
      </div>
      <div className="flex flex-col gap-2 pt-2">{children}</div>
    </section>
  );
}

function useRows(actions: RowActions) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [swiped, setSwiped] = useState<string | null>(null);
  const toggleExpand = useCallback((id: string) => {
    setExpanded((old) => {
      const next = new Set(old);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }, []);
  const { onToggleDone, onOpenDetail, onDeleteTodo } = actions;
  const openDetail = useCallback((task: TaskItem) => onOpenDetail(task.id), [onOpenDetail]);

  const row = (task: TaskItem) => (
    <SwipeRow
      key={task.id}
      label={task.title}
      open={swiped === task.id}
      onOpenChange={(open) => setSwiped(open ? task.id : null)}
      onDelete={() => {
        setSwiped(null);
        onDeleteTodo(task.id);
      }}
    >
      <TaskCard
        task={task}
        expanded={expanded.has(task.id)}
        onToggleExpand={toggleExpand}
        onToggleDone={onToggleDone}
        onOpenDetail={openDetail}
      />
    </SwipeRow>
  );
  return { row, closeSwipe: () => setSwiped(null) };
}

/** 选中那天的清单：特殊日、待办、虚线的「添加到这一天」。 */
export function DayList({
  day, today, state, actions, onAdd, onRetry,
}: {
  day: string;
  today: string;
  state: PlanState;
  actions: RowActions;
  onAdd: (day: string) => void;
  onRetry: () => void;
}) {
  const { row, closeSwipe } = useRows(actions);
  // 换了一天，上一天露出的删除钮要收回去
  useEffect(closeSwipe, [day]);
  const { plan, failed } = state;
  const { done, total } = summarize(plan?.tasks ?? []);

  return (
    <Card title={dayTitle(day)} badge={total > 0 && <CountBadge done={done} total={total} />}>
      {plan?.specials.map((s) => (
        <SpecialRow key={s.id} special={s} today={today} onOpen={actions.onOpenSpecial} />
      ))}
      {plan?.tasks.map(row)}
      {failed && (
        <button
          type="button"
          onClick={onRetry}
          className="nx-btn-quiet h-[52px] rounded-[14px] text-[15px]"
        >
          没能读出来，点一下重试
        </button>
      )}
      <button
        type="button"
        onClick={() => onAdd(day)}
        className="box-border flex min-h-[52px] items-center gap-[2px] rounded-[14px] border-[1.5px] border-dashed border-[rgb(20_24_33/0.18)] bg-transparent py-0 pl-1 pr-[14px] text-[15px] font-semibold text-[var(--nx-ink-2)]"
      >
        <span className="flex size-11 flex-none items-center justify-center">
          <PlusSmall size={20} />
        </span>
        <span>添加到这一天</span>
      </button>
    </Card>
  );
}

/** 单周视图下面的「接下来」：每条的时间胶囊前面加上是哪天。 */
export function UpcomingList({
  items, today, actions,
}: {
  items: UpcomingItem[];
  today: string;
  actions: RowActions;
}) {
  const { row } = useRows(actions);
  const count = items.filter((item) => item.kind === "task").length;
  return (
    <Card title="接下来" badge={count > 0 && <CountBadge total={count} />}>
      {items.map((item) => {
        if (item.kind === "special") {
          return (
            <SpecialRow
              key={item.special.id}
              special={item.special}
              today={today}
              withDate
              onOpen={actions.onOpenSpecial}
            />
          );
        }
        const { task } = item;
        const date = dayTitle(task.day);
        return row({ ...task, time: task.time ? `${date} ${task.time}` : date });
      })}
    </Card>
  );
}
