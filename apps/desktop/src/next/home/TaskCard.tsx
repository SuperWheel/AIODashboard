import { memo, type ReactNode } from "react";
import { childProgress, isOver, lateText, taskChips } from "../model/tasks";
import type { DayLabel, TaskItem } from "../model/types";
import { ChevronTurn, Collapse, DoneFade, FlipList } from "../motion";
import SwipeToDelete from "../todo/SwipeToDelete";
import type { SwipeRows } from "../todo/useSwipeDelete";
import Checkbox from "./Checkbox";
import EventIcon from "./EventIcon";
import { openOnTap } from "./eventTap";
import TaskChips from "./TaskChips";
import { useLongPress } from "./useLongPress";

interface TaskCardProps {
  task: TaskItem;
  /** 逻辑日 YYYY-MM-DD，胶囊里写「明天」要用 */
  today: string;
  /** 胶囊里的日期怎么写，缺省按「今天」卡片 */
  dayLabel?: DayLabel;
  /** 日历里某一天的清单：那一天的只写时间 */
  onDay?: string;
  /** 按标签筛选时，卡片上不再重复写标签 */
  hideTag?: boolean;
  expanded: boolean;
  onToggleExpand: (id: string) => void;
  onToggleDone: (id: string, done: boolean) => void;
  onOpenDetail: (task: TaskItem) => void;
  /** 点一下日程行。不传就点了没有反应，和待办行一样只能长按看详情 */
  onOpenEvent?: (id: string) => void;
  /** 不传就不能左滑 */
  swipe?: SwipeRows;
  swipeOpen?: boolean;
}

const backShadow = "inset 0 0 0 1px rgb(20 24 33 / 0.1), 0 1px 2px rgb(20 24 33 / 0.04)";
const line = "inset 0 0 0 1px var(--nx-line)";
// 半透明白叠在大卡片上的等效色：叠卡的正面必须不透明，否则会透出底卡的边线
const doneOpaque = "#fcfdfd";
const doneLine = "inset 0 0 0 1px rgb(20 24 33 / 0.045)";

/** 收起的父任务下面叠着的两张底卡 */
function Stack({ done }: { done: boolean }) {
  return (
    <span aria-hidden="true" className={done ? "opacity-55" : undefined}>
      <span
        aria-hidden="true"
        className="absolute inset-x-[8px] top-[18px] bottom-0 rounded-[14px]"
        style={{
          background: "color-mix(in srgb, var(--ac) 7%, #F4F6F8)",
          boxShadow: backShadow,
          transform: "translateY(6px) rotate(1.6deg)",
        }}
      />
      <span
        aria-hidden="true"
        className="absolute inset-x-[3px] top-[18px] bottom-0 rounded-[14px] bg-[#FBFCFD]"
        style={{ boxShadow: backShadow, transform: "translateY(3px) rotate(-1.5deg)" }}
      />
    </span>
  );
}

type RowProps = Pick<TaskCardProps, "task" | "onToggleDone" | "onOpenDetail" | "onOpenEvent"> & {
  sub?: boolean;
  /** 标题下面的胶囊 */
  chips?: ReactNode;
  /** 右边的展开按钮 */
  children?: ReactNode;
};

/** 卡片里的一行：父任务、子任务或日程。外形由卡片画，这里只有内容。 */
function TaskRow({ task, sub, chips, onToggleDone, onOpenDetail, onOpenEvent, children }: RowProps) {
  const open = () => onOpenDetail(task);
  const press = useLongPress(open);
  const tap = openOnTap(task, onOpenEvent);
  const over = isOver(task);
  const size = sub
    ? "min-h-[46px] py-px pr-[14px] pl-[2px] text-[15px]"
    : `min-h-[66px] py-[9px] pl-[4px] text-[16px] ${children ? "pr-[4px]" : "pr-[14px]"}`;

  return (
    <DoneFade
      done={over}
      data-press={sub ? "row" : "card"}
      data-no-drag={sub || undefined}
      {...press}
      onClick={tap}
      className={`flex items-center gap-[2px] select-none [-webkit-touch-callout:none] ${size}`}
    >
      {task.event ? (
        <span className="flex size-[44px] flex-none items-center justify-center">
          <EventIcon event={task.event} size={24} className={over ? "opacity-45" : ""} />
        </span>
      ) : (
        <Checkbox
          done={task.done}
          late={!sub && lateText(task) !== ""}
          size={sub ? "sub" : "card"}
          label={task.title}
          onToggle={(done) => onToggleDone(task.id, done)}
        />
      )}
      <div
        role="button"
        data-press={sub ? "row" : "card"}
        tabIndex={0}
        className="flex min-w-0 flex-1 flex-col gap-[5px]"
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            if (!event.repeat) (tap ?? open)();
          }
        }}
        onClick={(event) => {
          // 读屏器的激活没有指针手势。点日程由整行处理。
          if (!tap && event.detail === 0) open();
        }}
      >
        <div className={`truncate leading-[1.35] ${over ? "text-[var(--nx-ink-done)]" : "text-[var(--nx-ink)]"}`}>
          {task.title}
        </div>
        {chips}
      </div>
      {children}
    </DoneFade>
  );
}

export default memo(function TaskCard({
  task, today, dayLabel, onDay, hideTag, expanded, onToggleExpand, onToggleDone, onOpenDetail, onOpenEvent,
  swipe, swipeOpen = false,
}: TaskCardProps) {
  const { done, total } = childProgress(task);
  const over = isOver(task);
  const stacked = total > 0 && !expanded;
  const backgroundColor = !over ? "white" : stacked ? doneOpaque : "rgb(255 255 255 / 0.5)";
  const border = over ? doneLine : line;
  const frame = {
    className: "rounded-[14px]",
    style: { backgroundColor, boxShadow: stacked && !over ? `${border}, 0 2px 5px rgb(20 24 33 / 0.06)` : border },
  };
  const backdrop = stacked && <Stack done={over} />;

  const content = (
    <>
      <TaskRow
        task={task}
        chips={<TaskChips chips={taskChips(task, today, { dayLabel, onDay, hideTag })} done={over} />}
        onToggleDone={onToggleDone}
        onOpenDetail={onOpenDetail}
        onOpenEvent={onOpenEvent}
      >
        {total > 0 && (
          <button
            type="button"
            data-press="icon"
            aria-expanded={expanded}
            aria-label={`${expanded ? "收起" : "展开"}子任务，已完成 ${done} 个，共 ${total} 个`}
            className={`flex h-[44px] flex-none items-center gap-[3px] pr-[6px] pl-[8px] ${over ? "text-[var(--nx-ink-done-2)]" : "text-[var(--nx-ink-3)]"}`}
            onClick={(event) => {
              event.stopPropagation();
              onToggleExpand(task.id);
            }}
          >
            <span className="nx-num text-[13px] leading-none font-bold">
              <span className={over ? undefined : "text-[var(--aci)]"}>{done}</span>/{total}
            </span>
            <ChevronTurn open={expanded} />
          </button>
        )}
      </TaskRow>
      {total > 0 && (
        // 36px 让子任务的勾选框和父任务标题的第一个字左对齐
        <Collapse open={expanded} innerClassName="pl-[36px] pb-2">
          <FlipList>
            {task.children.map((child) => (
              <TaskRow
                key={child.id}
                task={child}
                sub
                onToggleDone={onToggleDone}
                onOpenDetail={onOpenDetail}
              />
            ))}
          </FlipList>
        </Collapse>
      )}
    </>
  );

  return (
    <div className={stacked ? "pb-[9px]" : undefined}>
      {swipe ? (
        <SwipeToDelete
          open={swipeOpen}
          onOpenChange={(open) => swipe.onOpenChange(task.id, open)}
          onRequestDelete={() => swipe.onRequestDelete(task.id)}
          onRequestEdit={swipe.onRequestEdit && (() => swipe.onRequestEdit?.(task.id))}
          frame={frame}
          backdrop={backdrop}
        >
          {content}
        </SwipeToDelete>
      ) : (
        <div className="relative">
          {backdrop}
          <div className={`relative ${frame.className}`} style={frame.style}>{content}</div>
        </div>
      )}
    </div>
  );
});
