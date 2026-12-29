import { useLayoutEffect, useRef, type ReactNode } from "react";
import DayRow from "../days/DayRow";
import type { DayView } from "../days/types";
import { CountBadge, ProgressBadge } from "../home/GroupCard";
import TaskCard from "../home/TaskCard";
import { useExpanded } from "../home/useExpanded";
import { firstDay } from "../model/schedule";
import { summarize } from "../model/tasks";
import type { TaskItem } from "../model/types";
import { FlipList, Presence, SwapView } from "../motion";
import SystemEventRow from "../system/SystemEventRow";
import type { SystemEvent } from "../system/types";
import type { SwipeRows } from "../todo/useSwipeDelete";
import { dayTitle } from "./dates";
import { PlusSmall } from "./icons";
import type { PlanState } from "./useCalendar";

export interface RowActions {
  onToggleDone: (id: string, done: boolean) => void;
  onOpenDetail: (task: TaskItem) => void;
  onOpenSpecial: (view: DayView) => void;
  /** 点一下日程行，打开编辑面板 */
  onOpenEvent: (id: string) => void;
  /** 点系统日程那一行 */
  onOpenSystem: (event: SystemEvent) => void;
  now: Date;
  swipe: SwipeRows;
  swipeOpenId: string | null;
}

function useRows(actions: RowActions, today: string) {
  const [expanded, onToggleExpand] = useExpanded();
  const special = (view: DayView) => (
    <DayRow key={`${view.day.id}-${view.on}`} view={view} onOpen={() => actions.onOpenSpecial(view)} />
  );
  const system = (event: SystemEvent, dated = false) => (
    <SystemEventRow key={`system-${event.key}`} event={event} now={actions.now} dated={dated} onOpen={actions.onOpenSystem} />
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
      onOpenEvent={actions.onOpenEvent}
      swipe={actions.swipe}
      swipeOpen={actions.swipeOpenId === item.id}
    />
  );
  return { special, system, task };
}

const card = "nx-glass flex flex-col rounded-[28px] p-[10px]";

function Heading({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex min-h-9 items-center gap-2 pl-2">
      <h2 className="m-0 text-[19px] leading-[1.2] font-bold">{title}</h2>
      {children}
    </div>
  );
}

/** 选中那天的清单：特殊日、系统日程、日程、待办、虚线的「添加到这一天」。 */
interface DayListProps {
  day: string;
  direction: -1 | 0 | 1;
  today: string;
  state: PlanState;
  specials: DayView[];
  events?: SystemEvent[];
  /** 系统日程没读成时的一句话 */
  stale?: string;
  actions: RowActions;
  onAdd: (day: string) => void;
  onRetry: () => void;
}

export function DayList(props: DayListProps) {
  // 新一天读到之前先留着上一天，否则会先滑进一张空卡，条目再一条条撑开
  const shown = useRef<DayListProps>();
  if (props.state.plan || props.state.failed) shown.current = props;
  return shown.current ? <Day {...shown.current} /> : null;
}

function Day({ day, direction, today, state, specials, events = [], stale, actions, onAdd, onRetry }: DayListProps) {
  const row = useRows(actions, today);
  const start = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const list = start.current?.parentElement;
    if (list) list.scrollTop = 0;
  }, [day]);
  const { plan, failed } = state;
  const { done, total } = summarize(plan?.tasks ?? []);

  return (
    <div ref={start}>
      <SwapView swapKey={day} direction={direction} axis="x" className={card}>
        <Heading title={dayTitle(day)}>{total > 0 && <ProgressBadge done={done} total={total} />}</Heading>
        <FlipList gap={8} className="pt-2">
          {specials.map(row.special)}
          {events.map((event) => row.system(event))}
          {stale && (
            <p key="stale" className="m-0 px-2 py-1 text-[13px] leading-[1.45] text-[var(--nx-ink-3)]">{stale}</p>
          )}
          {plan?.tasks.map((task) => row.task(task, day))}
          {failed && (
            <button
              type="button"
              key="retry"
              data-press="row"
              onClick={onRetry}
              className="nx-btn-quiet h-[52px] w-full rounded-[14px] text-[15px]"
            >
              没能读出来，点一下重试
            </button>
          )}
          <button
            type="button"
            key="add"
            data-press="row"
            onClick={() => onAdd(day)}
            className="box-border flex min-h-[52px] w-full items-center gap-[2px] rounded-[14px] border-[1.5px] border-dashed border-[rgb(20_24_33/0.18)] bg-transparent py-0 pl-1 pr-[14px] text-[15px] font-semibold text-[var(--nx-ink-2)]"
          >
            <span className="flex size-11 flex-none items-center justify-center">
              <PlusSmall size={20} />
            </span>
            <span>添加到这一天</span>
          </button>
        </FlipList>
      </SwapView>
    </div>
  );
}

/** 单周视图下面的「接下来」：时间胶囊里写上是哪天，同一天里特殊日在前，然后是系统日程。 */
export function UpcomingList({
  tasks, specials, events = [], today, actions,
}: {
  tasks: TaskItem[] | null;
  specials: DayView[];
  events?: { day: string; event: SystemEvent }[];
  today: string;
  actions: RowActions;
}) {
  const row = useRows(actions, today);
  const items = [
    ...specials.map((view) => ({ day: view.on, node: row.special(view) })),
    ...events.map(({ day, event }) => ({ day, node: row.system(event, true) })),
    ...(tasks ?? []).map((task) => ({ day: firstDay(task.schedule) ?? "", node: row.task(task) })),
  ].sort((a, b) => a.day.localeCompare(b.day));
  return (
    <Presence as="section" open={tasks !== null && items.length > 0} preset="rise" className={`${card} mt-[18px]`}>
      <Heading title="接下来">{!!tasks?.length && <CountBadge count={tasks.length} />}</Heading>
      <FlipList gap={8} className="pt-2">{items.map((item) => item.node)}</FlipList>
    </Presence>
  );
}
