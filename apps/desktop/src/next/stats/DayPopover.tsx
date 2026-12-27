import { useEffect, useState } from "react";
import { slashDay } from "./periods";
import { weekdayName } from "./describe";
import { DoneRows, Popover, PopoverTitle } from "./Popover";
import type { Selection } from "./selection";
import type { DoneItem } from "./types";

/** 月和年的热力图共用：某一天完成了几件，各是什么。件数先显示，条目读到再补上。 */
export function DayPopover({
  at,
  count,
  loadDay,
}: {
  at: Selection;
  count: number;
  loadDay: (day: string) => Promise<DoneItem[]>;
}) {
  const day = at.id;
  const [loaded, setLoaded] = useState<{ day: string; items: DoneItem[] } | null>(null);

  useEffect(() => {
    let live = true;
    if (count > 0) {
      loadDay(day).then(
        (items) => live && setLoaded({ day, items }),
        // 读不到明细时小窗里仍有日期和件数
        () => live && setLoaded(null),
      );
    }
    return () => {
      live = false;
    };
  }, [day, count, loadDay]);

  return (
    <Popover
      label={`${Number(day.slice(5, 7))}月${Number(day.slice(8, 10))}日完成的 ${count} 件`}
      at={at}
      width={200}
    >
      <PopoverTitle date title={slashDay(day)} hint={weekdayName(day)} value={`${count} 件`} />
      {count > 0 && loaded?.day === day && <DoneRows items={loaded.items} />}
    </Popover>
  );
}
