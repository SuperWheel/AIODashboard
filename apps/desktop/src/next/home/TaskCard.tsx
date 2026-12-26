import { Fragment, memo, type ReactNode } from "react";
import { childProgress, subtitleParts } from "../model/tasks";
import type { TaskItem } from "../model/types";
import Checkbox from "./Checkbox";
import { ChevronDown, ChevronUp } from "./icons";
import { useLongPress } from "./useLongPress";

interface TaskCardProps {
  task: TaskItem;
  expanded: boolean;
  onToggleExpand: (id: string) => void;
  onToggleDone: (id: string, done: boolean) => void;
  onOpenDetail: (task: TaskItem) => void;
}

const backShadow = "inset 0 0 0 1px rgb(20 24 33 / 0.1), 0 1px 2px rgb(20 24 33 / 0.04)";
const line = "inset 0 0 0 1px var(--nx-line)";
// 半透明白叠在大卡片上的等效色：叠卡的正面必须不透明，否则会透出底卡的边线
const doneOpaque = "bg-[#fcfdfd]";
const doneLine = "inset 0 0 0 1px rgb(20 24 33 / 0.045)";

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

function Subtitle({ task }: { task: TaskItem }) {
  const parts = subtitleParts(task);
  if (!parts.length) return null;
  const color = task.done ? "text-[var(--nx-ink-done-2)]" : "text-[var(--nx-ink-3)]";
  return (
    <div className={`flex flex-wrap items-center gap-[6px] text-[13px] leading-[1.3] ${color}`}>
      {parts.map(({ kind, text }, index) => (
        <Fragment key={kind + text}>
          {index > 0 && <span aria-hidden="true">·</span>}
          <span
            className={
              task.done || kind === "meta"
                ? undefined
                : kind === "time"
                  ? "nx-num font-semibold text-[var(--nx-ink-2)]"
                  : "font-semibold text-[var(--nx-late)]"
            }
          >
            {text}
          </span>
        </Fragment>
      ))}
    </div>
  );
}

type RowProps = Pick<TaskCardProps, "task" | "onToggleDone" | "onOpenDetail"> & {
  sub?: boolean;
  stacked?: boolean;
  children?: ReactNode;
};

function TaskRow({ task, sub, stacked, onToggleDone, onOpenDetail, children }: RowProps) {
  const open = () => onOpenDetail(task);
  const press = useLongPress(open);
  const size = sub
    ? "min-h-[50px] rounded-[12px] py-[3px] pl-[2px] pr-[14px] text-[15px]"
    : `min-h-[66px] rounded-[14px] py-[9px] pl-[4px] text-[16px] ${children ? "pr-[4px]" : "pr-[14px]"}`;
  const front = !task.done ? "bg-white" : stacked ? doneOpaque : "bg-white/50";
  const border = task.done ? doneLine : line;
  const boxShadow = stacked && !task.done ? `${border}, 0 2px 5px rgb(20 24 33 / 0.06)` : border;

  return (
    <div
      {...press}
      className={`select-none [-webkit-touch-callout:none] ${stacked ? "relative mb-[9px]" : ""}`}
    >
      {stacked && <Stack done={task.done} />}
      <div
        className={`relative flex items-center gap-[2px] ${size} ${front}`}
        style={{ boxShadow }}
      >
        <Checkbox
          done={task.done}
          late={task.overdueDays > 0}
          size={sub ? "sub" : "card"}
          label={task.title}
          onToggle={(done) => onToggleDone(task.id, done)}
        />
        <div
          role="button"
          tabIndex={0}
          aria-haspopup="dialog"
          className="flex min-w-0 flex-1 flex-col gap-[3px]"
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              if (!event.repeat) open();
            }
          }}
          onClick={(event) => {
            // 读屏器的激活没有指针手势。
            if (event.detail === 0) open();
          }}
        >
          <div className={`truncate leading-[1.35] ${task.done ? "text-[var(--nx-ink-done)]" : "text-[var(--nx-ink)]"}`}>
            {task.title}
          </div>
          {!sub && <Subtitle task={task} />}
        </div>
        {children}
      </div>
    </div>
  );
}

export default memo(function TaskCard({
  task, expanded, onToggleExpand, onToggleDone, onOpenDetail,
}: TaskCardProps) {
  const { done, total } = childProgress(task);
  const Chevron = expanded ? ChevronUp : ChevronDown;
  return (
    <div className="flex flex-col gap-[6px]">
      <TaskRow
        task={task}
        onToggleDone={onToggleDone}
        onOpenDetail={onOpenDetail}
        stacked={total > 0 && !expanded}
      >
        {total > 0 && (
          <button
            type="button"
            aria-expanded={expanded}
            aria-label={`${expanded ? "收起" : "展开"}子任务，已完成 ${done} 个，共 ${total} 个`}
            className={`flex h-[44px] flex-none items-center gap-[3px] pr-[6px] pl-[8px] ${task.done ? "text-[var(--nx-ink-done-2)]" : "text-[var(--nx-ink-3)]"}`}
            onClick={(event) => {
              event.stopPropagation();
              onToggleExpand(task.id);
            }}
          >
            <span className="nx-num text-[13px] leading-none font-bold">
              <span className={task.done ? undefined : "text-[var(--aci)]"}>{done}</span>/{total}
            </span>
            <Chevron size={18} />
          </button>
        )}
      </TaskRow>
      {expanded && total > 0 && (
        <div className="relative ml-[26px] flex flex-col gap-[6px]">
          <span
            aria-hidden="true"
            className="absolute top-[2px] bottom-[25px] -left-[14px] w-[2px] rounded-[1px] bg-[rgb(20_24_33/0.1)]"
          />
          {task.children.map((child) => (
            <TaskRow
              key={child.id}
              task={child}
              sub
              onToggleDone={onToggleDone}
              onOpenDetail={onOpenDetail}
            />
          ))}
        </div>
      )}
    </div>
  );
});
