import type { ReactNode } from "react";
import TaskChips from "../home/TaskChips";
import { taskChips } from "../model/tasks";
import type { DayLabel, TaskItem } from "../model/types";
import { CheckDraw, Presence } from "../motion";

/** 圆圈留在同一个位置退场，正常任务卡立即恢复交互。 */
export default function PickRow({
  task, today, dayLabel, hideTag, picking, picked, onToggle, children,
}: {
  task: TaskItem;
  today: string;
  dayLabel?: DayLabel;
  hideTag?: boolean;
  picking: boolean;
  picked: boolean;
  onToggle: (id: string) => void;
  children: ReactNode;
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
    <div className="relative">
      {picking ? (
        <button
          type="button"
          role="checkbox"
          data-press="card"
          aria-checked={picked}
          aria-label={task.title}
          onClick={() => onToggle(task.id)}
          className="flex min-h-[66px] w-full items-center rounded-[14px] py-[9px] pr-[14px] pl-[50px] text-left"
          style={look}
        >
          <span className="flex min-w-0 flex-1 flex-col gap-[5px]">
            <span className={`truncate text-[16px] leading-[1.35] ${task.done ? "text-[var(--nx-ink-done)]" : "text-[var(--nx-ink)]"}`}>
              {task.title}
            </span>
            <TaskChips chips={taskChips(task, today, { dayLabel, hideTag })} done={task.done} />
          </span>
        </button>
      ) : children}
      <Presence open={picking} as="span" preset="scale" aria-hidden="true"
        className="pointer-events-none absolute top-[11px] left-1 grid size-11 place-items-center">
        <CheckDraw round tone="danger" size="detail" checked={picked}
          className="[&>svg]:size-[14px] [&>svg]:stroke-[3]"
          style={picked ? undefined : { backgroundColor: "white", borderColor: "var(--nx-box)" }} />
      </Presence>
    </div>
  );
}
