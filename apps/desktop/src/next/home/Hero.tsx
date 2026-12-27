import { formatDateLine, localTime } from "../model/day";
import type { HeatmapModel } from "../model/types";
import Heatmap from "./Heatmap";

function Summary({ summary }: { summary: { total: number; done: number; remaining: number } | null }) {
  // 占住一行高度，读到数据时下面的内容不跳动
  if (!summary) return <>&nbsp;</>;
  if (summary.total === 0) return <>今天还没有安排</>;
  if (summary.remaining === 0) return <>今天的 {summary.total} 件事都做完了</>;
  return (
    <>
      今天还剩 <b className="nx-num font-bold text-[var(--aci)]">{summary.remaining}</b> 件事，已经做完{" "}
      {summary.done} 件
    </>
  );
}

export default function Hero({
  now,
  summary,
  heatmap,
}: {
  now: Date;
  summary: { total: number; done: number; remaining: number } | null;
  heatmap: HeatmapModel;
}) {
  return (
    <header className="flex flex-none flex-col gap-[18px]">
      <div className="flex flex-col items-start gap-1.5">
        <span className="text-[15px] font-semibold leading-[1.3] text-[var(--nx-ink-2)]">
          {formatDateLine(now)}
        </span>
        <h1 className="nx-num m-0 -ml-[3px] text-[66px] font-bold leading-none tracking-[-2.5px]">
          {localTime(now)}
        </h1>
        <span className="text-[15px] leading-[1.4] text-[var(--nx-ink-2)]">
          <Summary summary={summary} />
        </span>
      </div>
      <Heatmap model={heatmap} />
    </header>
  );
}
