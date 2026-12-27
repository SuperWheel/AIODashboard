import type { ReactNode } from "react";
import DayRow from "../days/DayRow";
import type { DayView } from "../days/types";
import GroupCard, { CountBadge, ProgressBadge } from "../home/GroupCard";
import TaskCard from "../home/TaskCard";
import { useExpanded } from "../home/useExpanded";
import { firstDay } from "../model/schedule";
import { summarize } from "../model/tasks";
import type { TaskItem } from "../model/types";
import type { SwipeRows } from "../todo/useSwipeDelete";
import { dayTitle } from "./dates";
import { PlusSmall } from "./icons";
import type { PlanState } from "./useCalendar";

export interface RowActions {
  onToggleDone: (id: string, done: boolean) => void;
  onOpenDetail: (task: TaskItem) => void;
  onOpenSpecial: (view: DayView) => void;
  swipe: SwipeRows;
  swipeOpenId: string | null;
}

function useRows(actions: RowActions, today: string) {
  const [expanded, onToggleExpand] = useExpanded();
  const special = (view: DayView) => (
    <DayRow key={`${view.day.id}-${view.on}`} view={view} onOpen={() => actions.onOpenSpecial(view)} />
  );
  /** onDay：清单是哪一天的；不给就写出日期 */
  const task = (item: TaskItem, onDay?: string) => (
    <TaskCard
      key={item.id}
      task={item}
      today={today}
      dayLabel="full"
      onDay={onDay}
      expanded={expanded.has(item.id)}
      onToggleExpand={onToggleExpand}
      onToggleDone={actions.onToggleDone}
      onOpenDetail={actions.onOpenDetail}
      swipe={actions.swipe}
      swipeOpen={actions.swipeOpenId === item.id}
    />
  );
  return { special, task };
}

function Rows({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-2 pt-2">{children}</div>;
}

/** 选中那天的清单：特殊日、待办、虚线的「添加到这一天」。 */
export function DayList({
  day, today, state, specials, actions, onAdd, onRetry,
}: {
  day: string;
  today: string;
  state: PlanState;
  specials: DayView[];
  actions: RowActions;
  onAdd: (day: string) => void;
  onRetry: () => void;
}) {
  const row = useRows(actions, today);
  const { plan, failed } = state;
  const { done, total } = summarize(plan?.tasks ?? []);

  return (
    <GroupCard title={dayTitle(day)} badge={total > 0 && <ProgressBadge done={done} total={total} />}>
      <Rows>
        {specials.map(row.special)}
        {plan?.tasks.map((task) => row.task(task, day))}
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
      </Rows>
    </GroupCard>
  );
}

/** 单周视图下面的「接下来」：时间胶囊里写上是哪天，同一天里特殊日在前。 */
export function UpcomingList({
  tasks, specials, today, actions,
}: {
  tasks: TaskItem[];
  specials: DayView[];
  today: string;
  actions: RowActions;
}) {
  const row = useRows(actions, today);
  const items = [
    ...specials.map((view) => ({ day: view.on, node: row.special(view) })),
    ...tasks.map((task) => ({ day: firstDay(task.schedule) ?? "", node: row.task(task) })),
  ].sort((a, b) => a.day.localeCompare(b.day));
  return (
    <GroupCard title="接下来" badge={tasks.length > 0 && <CountBadge count={tasks.length} />}>
      <Rows>{items.map((item) => item.node)}</Rows>
    </GroupCard>
  );
}
