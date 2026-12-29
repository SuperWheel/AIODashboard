import { memo } from "react";
import { Entrance } from "./playback";
import { MonthReport, WeekReport, YearReport, type ReportProps } from "./reports";

const REPORTS = { week: memo(WeekReport), month: memo(MonthReport), year: memo(YearReport) };

// 邻页静态预挂，换槽时保留同一棵图表树。
export function ReportPane({ start, ...props }: ReportProps & { start: number | null }) {
  const Report = REPORTS[props.period.scope];
  return (
    <Entrance.Provider value={start}>
      <div className="flex flex-col gap-[18px]">
        <Report {...props} />
      </div>
    </Entrance.Provider>
  );
}
