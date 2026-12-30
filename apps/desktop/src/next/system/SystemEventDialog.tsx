import { useEffect, useMemo, useSyncExternalStore } from "react";
import { CalendarIcon, Clock, Close, Pencil } from "../home/icons";
import { localDay } from "../model/day";
import { Collapse, Popup } from "../motion";
import { TodoSheet } from "../sheet";
import { showNotice } from "../shell/Notice";
import { createEventActions, NO_ACTIONS } from "./eventActions";
import { EventAsks, EventButtons } from "./EventAsks";
import { limitsOf } from "./eventForm";
import { calendarLabel, detailTime, eventColor, eventTitle, stateText } from "./events";
import type { SystemEvent, SystemSource } from "./types";

const CHIP =
  "nx-soft-chip inline-flex min-h-[32px] max-w-full items-center rounded-[16px] text-[13px] leading-[1.3] font-semibold";

const nothing = () => () => {};
const IDLE = {
  ask() {}, setScope() {}, cancel() {}, confirm: async () => {}, load: async () => {},
  confirmGuests: async () => {}, cancelGuests() {},
};

/** 系统日程的详情，版式同任务详情。改和删都直接写回系统日历，只读的日历除外。 */
export default function SystemEventDialog({ event, now, source, onClose, onChanged }: {
  event: SystemEvent | null;
  now: Date;
  source: Pick<SystemSource, "openEvent" | "eventDetail" | "convertEvent" | "deleteEvent" | "editEvent">;
  onClose: () => void;
  /** 转成了待办，或者在系统日历里改了、删了 */
  onChanged: () => void;
}) {
  const state = event && stateText(event, now);
  const place = event?.location?.trim();
  const actions = useMemo(() => event && createEventActions(source, event, () => {
    onClose();
    onChanged();
  }), [source, event, onClose, onChanged]);
  useEffect(() => void actions?.load(), [actions]);
  const getView = actions?.getSnapshot ?? (() => NO_ACTIONS);
  const view = useSyncExternalStore(actions?.subscribe ?? nothing, getView, getView);
  const { detail, edit } = view;
  const openCalendar = () => event && void source.openEvent(event).catch(() => showNotice("系统日历没有打开"));
  return (
    <>
      <Popup
        open={event !== null}
        onClose={onClose}
        label="系统日程详情"
        variant="dialog"
        zIndex={40}
        className="nx-soft-glass flex max-h-[calc(100%-32px)] w-[calc(100%-32px)] min-w-0 flex-col overflow-hidden rounded-[28px] pt-[12px]"
      >
        {event && (
          <>
            <div className="mx-[12px] flex flex-none items-center justify-between">
              <span className="flex min-w-0 gap-[8px]">
                {detail?.can_edit && (
                  <button
                    type="button"
                    onClick={() => actions?.ask("edit")}
                    className="nx-btn-primary flex h-[44px] flex-none items-center gap-[6px] rounded-[22px] pr-[16px] pl-[14px] text-[15px] font-semibold"
                  >
                    <Pencil size={16} />
                    <span>编辑</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={openCalendar}
                  className="nx-btn-quiet flex h-[44px] flex-none items-center rounded-[22px] px-[16px] text-[15px] font-semibold"
                >
                  在系统日历里打开
                </button>
              </span>
              <button
                type="button"
                aria-label="关闭"
                data-press="icon"
                className="nx-btn-quiet flex size-[44px] flex-none items-center justify-center rounded-full p-0"
                onClick={onClose}
              >
                <Close size={18} />
              </button>
            </div>
            <div key={event.key} className="nx-scroll min-h-0 overflow-y-auto overscroll-contain">
              <div className="flex flex-col gap-[16px] px-[16px] pt-[16px] pb-[18px]">
                <div className="-ml-[10px] flex items-start gap-[2px]">
                  <span
                    className="-mt-[7px] flex size-[44px] flex-none items-center justify-center"
                    style={{ color: eventColor(event) }}
                  >
                    <CalendarIcon size={24} />
                  </span>
                  <h2 className="m-0 min-w-0 flex-1 text-[21px] leading-[1.4] font-bold [overflow-wrap:anywhere]">
                    {eventTitle(event)}
                  </h2>
                </div>
                <div className="flex flex-wrap gap-[8px]">
                  <span className={`${CHIP} gap-[6px] pr-[12px] pl-[10px] text-[var(--nx-ink-body)]`}>
                    <Clock size={15} />
                    <span className="nx-num">{detailTime(event, localDay(now))}</span>
                  </span>
                  {state && (
                    <span className={`${CHIP} px-[12px] ${state === "进行中" ? "text-[var(--aci)]" : "text-[var(--nx-ink-3)]"}`}>
                      {state}
                    </span>
                  )}
                  <span className={`${CHIP} gap-[7px] pr-[12px] pl-[11px] text-[var(--nx-ink-body)]`}>
                    <span
                      aria-hidden="true"
                      className="size-[8px] flex-none rounded-full"
                      style={{ background: eventColor(event) }}
                    />
                    <span className="truncate">系统日历</span>
                  </span>
                </div>
                {place && (
                  <p className="m-0 text-[15px] leading-[1.6] whitespace-pre-wrap text-[var(--nx-ink-body)] [overflow-wrap:anywhere]">
                    地点：{place}
                  </p>
                )}
                <p className="m-0 text-[12px] leading-[1.3] text-[var(--nx-ink-3)]">来自系统日历「{calendarLabel(event.calendar_name)}」</p>
                <Collapse open={view.detail !== null || view.failed} className="-mt-[4px]">
                  {actions && <EventButtons view={view} actions={actions} onOpenCalendar={openCalendar} />}
                </Collapse>
              </div>
            </div>
          </>
        )}
      </Popup>
      <TodoSheet
        mode="edit"
        open={!!edit}
        session={edit?.session}
        initial={edit?.before}
        system={detail && edit ? limitsOf(detail, edit.scope) : undefined}
        tags={[]}
        now={now}
        saving={view.busy}
        onSave={(value) => void actions?.save(value)}
        onClose={() => actions?.closeEdit()}
      />
      <EventAsks view={view} actions={actions ?? IDLE} today={localDay(now)} />
    </>
  );
}
