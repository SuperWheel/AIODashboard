import { useEffect, useRef } from "react";
import { useLongPress } from "../home/useLongPress";
import { summarize } from "../model/tasks";
import type { TaskItem } from "../model/types";
import { dayTitle, distanceLabel, weekdayLabel } from "./dates";
import { CountBadge, type RowActions } from "./DayList";
import { SpecialIcon, Tick } from "./icons";
import { POPOVER } from "./layout";
import type { PlanState } from "./useCalendar";

const rowLook = "flex flex-none items-start gap-2 rounded-[14px] bg-white p-[10px] shadow-[inset_0_0_0_1px_var(--nx-line)]";
const titleLook = "block truncate text-[13.5px] font-semibold leading-[1.35]";
const timeLook = "nx-num mt-[3px] block text-[11px] leading-[1.2] text-[var(--nx-ink-3)]";

function PopoverTask({ task, onToggleDone, onOpenDetail }: {
  task: TaskItem;
  onToggleDone: RowActions["onToggleDone"];
  onOpenDetail: RowActions["onOpenDetail"];
}) {
  const open = () => onOpenDetail(task.id);
  const press = useLongPress(open);
  const late = task.overdueDays > 0;
  return (
    <li
      {...press}
      className={`${rowLook} select-none [-webkit-touch-callout:none]`}
      style={{ opacity: task.done ? 0.6 : undefined }}
    >
      <button
        type="button"
        role="checkbox"
        aria-checked={task.done}
        aria-label={`${task.done ? "取消完成" : "完成"}：${task.title}`}
        onClick={() => onToggleDone(task.id, !task.done)}
        className="-m-[10px] flex flex-none border-0 bg-transparent p-[10px]"
      >
        <span
          className={`mt-px box-border flex size-[18px] items-center justify-center rounded-[6px] ${
            task.done
              ? "bg-[color-mix(in_srgb,var(--ac)_30%,#fff)] text-[var(--aci)]"
              : `border-[1.8px] ${late ? "border-[var(--nx-late-box)]" : "border-[#9AA1AD]"}`
          }`}
        >
          {task.done && <Tick size={12} />}
        </span>
      </button>
      <div
        role="button"
        tabIndex={0}
        className="min-w-0 flex-1"
        onKeyDown={(event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          if (!event.repeat) open();
        }}
        onClick={(event) => {
          // 读屏器的激活没有指针手势
          if (event.detail === 0) open();
        }}
      >
        <span className={titleLook}>{task.title}</span>
        {late
          ? <span className={`${timeLook} text-[var(--nx-late)]!`}>延期 {task.overdueDays} 天</span>
          : task.time && <span className={timeLook}>{task.time}</span>}
      </div>
    </li>
  );
}

/** 整月展开时点某一天弹出的小卡片。点卡片外或按 Esc 收起。 */
export default function DayPopover({
  day, today, state, box, onClose, onToggleDone, onOpenDetail,
}: {
  day: string;
  today: string;
  state: PlanState;
  box: { left: number; top: number; origin: string };
  onClose: () => void;
  onToggleDone: RowActions["onToggleDone"];
  onOpenDetail: RowActions["onOpenDetail"];
}) {
  const card = useRef<HTMLElement>(null);
  useEffect(() => {
    const before = document.activeElement;
    card.current?.focus({ preventScroll: true });
    return () => {
      if (before instanceof HTMLElement) before.focus({ preventScroll: true });
    };
  }, []);

  const { plan, failed } = state;
  const { done, total } = summarize(plan?.tasks ?? []);
  const { width, height, veil } = POPOVER;
  return (
    <div
      className="absolute inset-0 z-30"
      onKeyDown={(e) => e.key === "Escape" && onClose()}
    >
      <div aria-hidden="true" className="absolute inset-0" onClick={onClose} />
      <div
        aria-hidden="true"
        className="cal-veil pointer-events-none absolute rounded-[88px]"
        style={{
          left: box.left - veil,
          top: box.top - veil,
          width: width + veil * 2,
          height: height + veil * 2,
        }}
      />
      <section
        ref={card}
        tabIndex={-1}
        role="dialog"
        aria-label={`${dayTitle(day)}的全部安排`}
        className="cal-pop absolute box-border flex flex-col overflow-hidden rounded-[26px] px-2 pt-1.5 outline-none!"
        style={{ left: box.left, top: box.top, width, height, transformOrigin: box.origin }}
      >
        <header className="flex h-11 flex-none items-center gap-1.5 pl-2 pr-1.5">
          <h2 className="nx-num m-0 text-[19px] font-bold leading-none tracking-[-0.2px]">
            {Number(day.slice(5, 7))}/{Number(day.slice(8))}
          </h2>
          <span className="flex-1 text-[14px] font-semibold leading-none text-[var(--nx-ink-2)]">
            {weekdayLabel(day)}
          </span>
          {total > 0 && <CountBadge done={done} total={total} />}
        </header>
        <ul className="cal-pop-list nx-scroll m-0 flex min-h-0 flex-1 list-none flex-col gap-1.5 overflow-y-auto overscroll-contain p-0 pb-[26px]">
          {plan?.specials.map((s) => (
            <li key={s.id} className={rowLook}>
              <span className="mt-px flex-none"><SpecialIcon kind={s.kind} size={18} color={s.color} /></span>
              <span className="min-w-0 flex-1">
                <span className={titleLook}>{s.title}</span>
                <span className={timeLook}>{distanceLabel(today, s.day)}</span>
              </span>
            </li>
          ))}
          {plan?.tasks.map((task) => (
            <PopoverTask
              key={task.id}
              task={task}
              onToggleDone={onToggleDone}
              onOpenDetail={onOpenDetail}
            />
          ))}
          {(failed || (plan && !plan.tasks.length && !plan.specials.length)) && (
            <li className="px-2 py-3 text-[13px] text-[var(--nx-ink-3)]">
              {failed ? "没能读出来" : "这一天没有安排"}
            </li>
          )}
        </ul>
      </section>
    </div>
  );
}
