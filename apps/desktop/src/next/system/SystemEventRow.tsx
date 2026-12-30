import { CalendarIcon } from "../home/icons";
import { localDay } from "../model/day";
import { detailTime, eventColor, eventState, eventTitle, rowTime, stateText } from "./events";
import type { SystemEvent } from "./types";

/**
 * 当天清单里的一行系统日程。版式和特殊日那一行一致：图标在勾选框那一格，不能打勾也不能左滑。
 * 右边固定写「系统日历」，和 AIOlist 自己的日程区分开；在哪个日历里，点开详情能看到。
 */
export default function SystemEventRow({ event, now, dated, onOpen }: {
  event: SystemEvent;
  now: Date;
  /** 清单里不止一天时写出日期 */
  dated?: boolean;
  onOpen: (event: SystemEvent) => void;
}) {
  const ended = eventState(event, now) === "ended";
  // 地点可能有好几行，这里只放第一行
  const place = event.location?.trim().split("\n")[0].trim();
  const sub = [(dated ? detailTime : rowTime)(event, localDay(now)), stateText(event, now), place].filter(Boolean).join(" · ");
  return (
    <button
      type="button"
      data-press="row"
      data-ended={ended || undefined}
      className="box-border flex min-h-[66px] w-full items-center gap-[2px] rounded-[14px] py-[9px] pr-[14px] pl-[4px] text-left"
      style={{
        background: ended ? "rgb(255 255 255 / 0.5)" : "#fff",
        boxShadow: `inset 0 0 0 1px ${ended ? "rgb(20 24 33 / 0.045)" : "var(--nx-line)"}`,
      }}
      onClick={() => onOpen(event)}
    >
      <span
        role="img"
        aria-label="系统日程"
        className={`flex size-[44px] flex-none items-center justify-center ${ended ? "opacity-45" : ""}`}
        style={{ color: eventColor(event) }}
      >
        <CalendarIcon size={24} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
        <span className={`truncate text-[16px] leading-[1.35] ${ended ? "text-[var(--nx-ink-done)]" : ""}`}>
          {eventTitle(event)}
        </span>
        <span className="nx-num truncate text-[13px] leading-[1.3] text-[var(--nx-ink-3)]">{sub}</span>
      </span>
      <span className="ml-[8px] max-w-[84px] flex-none truncate text-[12px] leading-[1.3] text-[var(--nx-ink-3)]">
        系统日历
      </span>
    </button>
  );
}
