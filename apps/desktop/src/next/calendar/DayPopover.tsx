import { KindIcon } from "../days/icons";
import { distance, rowText } from "../days/text";
import type { DayView } from "../days/types";
import { CalendarIcon } from "../home/icons";
import EventIcon from "../home/EventIcon";
import { openOnTap } from "../home/eventTap";
import { ProgressBadge } from "../home/GroupCard";
import { useLongPress } from "../home/useLongPress";
import { formatWeekday } from "../model/day";
import { withRepeat } from "../model/repeat";
import { scheduleText } from "../model/schedule";
import { eventStateText, isOver, lateText, summarize } from "../model/tasks";
import type { TaskItem } from "../model/types";
import { CheckDraw, DoneFade, Popup } from "../motion";
import { eventColor, eventState, eventTitle, rowTime, stateText } from "../system/events";
import type { SystemEvent } from "../system/types";
import { dayTitle } from "./dates";
import type { RowActions } from "./DayList";
import { POPOVER } from "./layout";
import type { PlanState } from "./useCalendar";

const rowLook = "flex flex-none items-center gap-2 rounded-[14px] bg-white p-[10px] shadow-[inset_0_0_0_1px_var(--nx-line)]";
const titleLook = "block truncate text-[13.5px] font-semibold leading-[1.35]";
const timeLook = "nx-num mt-[3px] block text-[11px] leading-[1.2] text-[var(--nx-ink-3)]";

function PopoverTask({ task, day, today, onToggleDone, onOpenDetail, onOpenEvent }: {
  task: TaskItem;
  day: string;
  today: string;
  onToggleDone: RowActions["onToggleDone"];
  onOpenDetail: RowActions["onOpenDetail"];
  onOpenEvent: RowActions["onOpenEvent"];
}) {
  const open = () => onOpenDetail(task);
  const press = useLongPress(open);
  const tap = openOnTap(task, onOpenEvent);
  const over = isOver(task);
  const late = lateText(task);
  const when = [scheduleText(task.schedule, today, { hideDay: day }), eventStateText(task)];
  const time = withRepeat(when.filter(Boolean).join(" · "), task.repeat);
  return (
    <li className="flex flex-none">
      <DoneFade done={over}
        {...press}
        onClick={tap}
        className={`${rowLook} min-w-0 flex-1! select-none [-webkit-touch-callout:none]`}
        // DoneFade 的完成色没有放进 @layer，工具类压不过它
        style={{ color: "var(--nx-ink)", opacity: over ? 0.6 : undefined }}
      >
        {task.event ? <EventIcon event={task.event} size={18} /> : (
          <button
            type="button"
            role="checkbox"
            data-press="icon"
            aria-checked={task.done}
            aria-label={`${task.done ? "取消完成" : "完成"}：${task.title}`}
            onClick={() => onToggleDone(task.id, !task.done)}
            className="-m-[10px] flex flex-none border-0 bg-transparent p-[10px] -outline-offset-2!"
          >
            <CheckDraw checked={task.done} className="[&_svg]:size-3 [&_svg]:stroke-current [&_svg]:stroke-[3.4]" style={{
              width: 18, height: 18, borderRadius: 6, color: "var(--aci)",
              backgroundColor: task.done ? "color-mix(in srgb, var(--ac) 30%, #fff)" : "transparent",
              borderWidth: task.done ? 0 : 1.8, borderColor: late ? "var(--nx-late-box)" : "#9AA1AD",
            }} />
          </button>
        )}
        <div
          role="button"
          data-press="row"
          tabIndex={0}
          className="min-w-0 flex-1"
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            if (!event.repeat) (tap ?? open)();
          }}
          onClick={(event) => {
            // 读屏器的激活没有指针手势。点日程由整行处理
            if (!tap && event.detail === 0) open();
          }}
        >
          <span className={titleLook}>{task.title}</span>
          {late
            ? <span className={`${timeLook} text-[var(--nx-late)]!`}>{late}</span>
            : time && <span className={timeLook}>{time}</span>}
        </div>
      </DoneFade>
    </li>
  );
}

function PopoverSystem({ event, today, now, onOpen }: {
  event: SystemEvent;
  today: string;
  now: Date;
  onOpen: RowActions["onOpenSystem"];
}) {
  const sub = [rowTime(event, today), stateText(event, now), event.calendar_name].filter(Boolean).join(" · ");
  return (
    <li className="flex flex-none">
      <button
        type="button"
        data-press="row"
        className={`${rowLook} min-w-0 flex-1! text-left ${eventState(event, now) === "ended" ? "opacity-60" : ""}`}
        onClick={() => onOpen(event)}
      >
        <span role="img" aria-label="系统日程" className="flex-none" style={{ color: eventColor(event) }}>
          <CalendarIcon size={18} />
        </span>
        <span className="min-w-0 flex-1">
          <span className={titleLook}>{eventTitle(event)}</span>
          <span className={`${timeLook} truncate`}>{sub}</span>
        </span>
      </button>
    </li>
  );
}

/** 整月展开时点某一天弹出的小卡片。点卡片外或按 Esc 收起。 */
export default function DayPopover({
  anchor, day, today, state, specials, events = [], stale, now, box, onClose, onToggleDone, onOpenDetail, onOpenSpecial, onOpenEvent, onOpenSystem,
}: {
  day: string;
  today: string;
  state: PlanState;
  specials: DayView[];
  events?: SystemEvent[];
  /** 系统日程没读成时的一句话 */
  stale?: string;
  now: Date;
  anchor?: HTMLElement;
  box?: { left: number; top: number };
  onClose: () => void;
  onToggleDone: RowActions["onToggleDone"];
  onOpenDetail: RowActions["onOpenDetail"];
  onOpenSpecial: RowActions["onOpenSpecial"];
  onOpenEvent: RowActions["onOpenEvent"];
  onOpenSystem: RowActions["onOpenSystem"];
}) {
  const { plan, failed } = state;
  const { done, total } = summarize(plan?.tasks ?? []);
  const { width, height, veil } = POPOVER;
  return (
    <Popup
      open={!!anchor}
      onClose={onClose}
      variant="dialog"
      label={`${dayTitle(day)}的全部安排`}
      anchor={anchor}
      placement="none"
      halo={veil}
      zIndex={30}
      className="cal-pop box-border flex flex-col overflow-hidden rounded-[26px] px-2 pt-1.5"
      style={{ ...box, width, height }}
    >
      <header className="flex h-11 flex-none items-center gap-1.5 pl-2 pr-1.5">
        <h2 className="nx-num m-0 text-[19px] font-bold leading-none tracking-[-0.2px]">
          {Number(day.slice(5, 7))}/{Number(day.slice(8))}
        </h2>
        <span className="flex-1 text-[14px] font-semibold leading-none text-[var(--nx-ink-2)]">
          {formatWeekday(day)}
        </span>
        {total > 0 && <ProgressBadge done={done} total={total} />}
      </header>
      <ul className="cal-pop-list nx-scroll m-0 flex min-h-0 flex-1 list-none flex-col gap-1.5 overflow-y-auto overscroll-contain p-0 pb-[26px]">
        {specials.map((view) => (
          <li key={view.day.id} className="flex flex-none">
            <button
              type="button"
              data-press="row"
              className={`${rowLook} min-w-0 flex-1! text-left`}
              onClick={() => onOpenSpecial(view)}
            >
              <span className="flex-none" style={{ color: view.day.color }}>
                <KindIcon kind={view.day.kind} size={18} />
              </span>
              <span className="min-w-0 flex-1">
                <span className={titleLook}>{rowText(view).title}</span>
                <span className={timeLook}>{distance(view)}</span>
              </span>
            </button>
          </li>
        ))}
        {events.map((event) => (
          <PopoverSystem key={`system-${event.key}`} event={event} today={today} now={now} onOpen={onOpenSystem} />
        ))}
        {stale && <li className="px-2 py-1 text-[12px] leading-[1.45] text-[var(--nx-ink-3)]">{stale}</li>}
        {plan?.tasks.map((task) => (
          <PopoverTask
            key={task.id}
            task={task}
            day={day}
            today={today}
            onToggleDone={onToggleDone}
            onOpenDetail={onOpenDetail}
            onOpenEvent={onOpenEvent}
          />
        ))}
        {(failed || (plan && !plan.tasks.length && !specials.length && !events.length)) && (
          <li className="px-2 py-3 text-[13px] text-[var(--nx-ink-3)]">
            {failed ? "没能读出来" : "这一天没有安排"}
          </li>
        )}
      </ul>
    </Popup>
  );
}
