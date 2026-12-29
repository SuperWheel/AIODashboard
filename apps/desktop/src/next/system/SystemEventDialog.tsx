import { useEffect, useMemo, useSyncExternalStore } from "react";
import { CalendarIcon, Clock, Close } from "../home/icons";
import { localDay } from "../model/day";
import { Collapse, Popup } from "../motion";
import { showNotice } from "../shell/Notice";
import { createEventActions } from "./eventActions";
import { EventAsks, EventButtons } from "./EventAsks";
import { detailTime, eventColor, eventTitle, stateText } from "./events";
import type { SystemEvent, SystemSource } from "./types";

const CHIP =
  "nx-soft-chip inline-flex min-h-[32px] max-w-full items-center rounded-[16px] text-[13px] leading-[1.3] font-semibold";

const NO_VIEW = { detail: null, failed: false, ask: null, busy: false };
const nothing = () => () => {};
const IDLE = { ask() {}, setScope() {}, cancel() {}, confirm: async () => {}, load: async () => {} };

/** 系统日程的详情，版式同任务详情。能转成待办、能删，要改就去系统日历里改。 */
export default function SystemEventDialog({ event, now, source, onClose, onChanged }: {
  event: SystemEvent | null;
  now: Date;
  source: Pick<SystemSource, "openEvent" | "eventDetail" | "convertEvent" | "deleteEvent">;
  onClose: () => void;
  /** 转成了待办，或从系统日历里删掉了 */
  onChanged: () => void;
}) {
  const state = event && stateText(event, now);
  const place = event?.location?.trim();
  const actions = useMemo(() => event && createEventActions(source, event, () => {
    onClose();
    onChanged();
  }), [source, event, onClose, onChanged]);
  useEffect(() => void actions?.load(), [actions]);
  const getView = actions?.getSnapshot ?? (() => NO_VIEW);
  const view = useSyncExternalStore(actions?.subscribe ?? nothing, getView, getView);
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
              <button
                type="button"
                onClick={openCalendar}
                className="nx-btn-primary flex h-[44px] flex-none items-center rounded-[22px] px-[16px] text-[15px] font-semibold"
              >
                在系统日历里打开
              </button>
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
                    <span className="truncate">{event.calendar_name}</span>
                  </span>
                </div>
                {place && (
                  <p className="m-0 text-[15px] leading-[1.6] whitespace-pre-wrap text-[var(--nx-ink-body)] [overflow-wrap:anywhere]">
                    地点：{place}
                  </p>
                )}
                <p className="m-0 text-[12px] leading-[1.3] text-[var(--nx-ink-3)]">来自系统日历，要改请到系统日历里改</p>
                <Collapse open={view.detail !== null || view.failed} className="-mt-[4px]">
                  {actions && <EventButtons view={view} actions={actions} onOpenCalendar={openCalendar} />}
                </Collapse>
              </div>
            </div>
          </>
        )}
      </Popup>
      <EventAsks view={view} actions={actions ?? IDLE} today={localDay(now)} />
    </>
  );
}
