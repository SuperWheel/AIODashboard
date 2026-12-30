import { minuteOf } from "../model/day";
import { eventColor, eventState, eventTitle } from "../system/events";
import type { SystemEvent } from "../system/types";
import type { SystemLine } from "./types";

type Lines = ReadonlyMap<string, SystemLine[]>;

const same = (a: SystemLine[], b: SystemLine[] | undefined) =>
  a.length === b?.length && a.every((line, i) => {
    const old = b[i];
    return line.key === old.key && line.label === old.label && line.color === old.color
      && line.at === old.at && line.ended === old.ended;
  });

/**
 * 每天格子里要写的系统日程。每次重读、每过一分钟都会算一遍，
 * 内容没变的那天沿用 before 里的数组，全都没变就还回 before，月历就不用重画。
 */
export function systemLines(
  byDay: ReadonlyMap<string, SystemEvent[]>, now: Date, before: Lines = new Map(),
): Lines {
  let changed = byDay.size !== before.size;
  const next = new Map<string, SystemLine[]>();
  for (const [day, events] of byDay) {
    const lines = events.map((event): SystemLine => ({
      key: event.key,
      label: eventTitle(event),
      color: eventColor(event),
      at: event.all_day || event.start_day < day ? "" : event.start_time ?? "",
      ended: eventState(event, now) === "ended",
    }));
    const old = before.get(day);
    const kept = same(lines, old);
    if (!kept) changed = true;
    next.set(day, kept ? old! : lines);
  }
  return changed ? next : before;
}

/** 记住上一次的结果，给日历页用。 */
export function createSystemLines() {
  let result: Lines = new Map();
  let seen: { byDay: ReadonlyMap<string, SystemEvent[]>; minute: number } | null = null;
  return (byDay: ReadonlyMap<string, SystemEvent[]>, now: Date): Lines => {
    const minute = minuteOf(now);
    if (seen?.byDay !== byDay || seen.minute !== minute) {
      seen = { byDay, minute };
      result = systemLines(byDay, now, result);
    }
    return result;
  };
}
