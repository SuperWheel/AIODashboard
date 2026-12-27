import { memo } from "react";
import { Check } from "../home/icons";
import TaskChips from "../home/TaskChips";
import { taskChips } from "../model/tasks";
import type { DayLabel, TaskItem } from "../model/types";
import { DANGER } from "./danger";

/** 批量删除时的一条：前面是圆形勾选，选中描红边。 */
export default memo(function PickRow({
  task,
  today,
  dayLabel,
  hideTag,
  picked,
  onToggle,
}: {
  task: TaskItem;
  today: string;
  dayLabel?: DayLabel;
  hideTag?: boolean;
  picked: boolean;
  onToggle: (id: string) => void;
}) {
  const look = picked
    ? {
        background: "color-mix(in srgb, #C2412D 5%, #fff)",
        boxShadow: "inset 0 0 0 1.5px color-mix(in srgb, #C2412D 50%, #fff)",
      }
    : {
        background: task.done ? "rgb(255 255 255 / 0.5)" : "#fff",
        boxShadow: `inset 0 0 0 1px rgb(20 24 33 / ${task.done ? 0.045 : 0.07})`,
      };
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={picked}
      aria-label={task.title}
      onClick={() => onToggle(task.id)}
      className="flex min-h-[66px] w-full items-center gap-[2px] rounded-[14px] py-[9px] pr-[14px] pl-[4px] text-left"
      style={look}
    >
      <span className="flex size-[44px] flex-none items-center justify-center">
        {picked ? (
          <span
            className="flex size-[24px] items-center justify-center rounded-full text-white"
            style={{ background: DANGER.background }}
          >
            <Check size={14} strokeWidth={3} />
          </span>
        ) : (
          <span className="size-[24px] rounded-full border-2 border-[var(--nx-box)] bg-white" />
        )}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-[5px]">
        <span className={`truncate text-[16px] leading-[1.35] ${task.done ? "text-[var(--nx-ink-done)]" : "text-[var(--nx-ink)]"}`}>
          {task.title}
        </span>
        <TaskChips chips={taskChips(task, today, { dayLabel, hideTag })} done={task.done} />
      </span>
    </button>
  );
});
