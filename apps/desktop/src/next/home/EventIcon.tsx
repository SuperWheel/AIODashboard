import type { TaskEvent } from "../model/types";
import { CalendarIcon } from "./icons";

/** 日程行首的日历图标，和底栏是同一枚，取日程自己的颜色。 */
export default function EventIcon({ event, size, className = "" }: {
  event: TaskEvent;
  size: number;
  className?: string;
}) {
  return (
    <span role="img" aria-label="日程" className={`flex flex-none ${className}`} style={{ color: event.color }}>
      <CalendarIcon size={size} />
    </span>
  );
}
