import { formatDateLine, localTime } from "../model/day";
import type { HeatmapModel } from "../model/types";
import { PinHeader, PinPart } from "../motion";
import { PIN_BLEED } from "../shell/PinTitle";
import { ProgressBadge } from "./GroupCard";
import Heatmap from "./Heatmap";

/** 大字时钟：66px → 24px，行中心从 --nx-top + 58.5 升到 + 16 */
const CLOCK = { x: 3, y: -42.5, scale: 24 / 66 };
/** 日期和小结跟着内容往上走，半程淡完，免得和缩小的时钟叠在一起 */
const LEAVE = { y: -32, opacity: 0 };
/** 置顶日期跟在时钟右边一起到位：半程时钟还宽 51px、低 21px，从那里开始淡入 */
const FOLLOW = { x: 51, y: 21, opacity: 0 };
const PIN_LINE =
  "absolute top-[calc(var(--nx-top)-4px)] flex h-[40px] items-center text-[13px] font-semibold text-[var(--nx-ink-2)]";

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
    <>
      <PinHeader className={`${PIN_BLEED} items-start gap-1.5`}>
        <PinPart swap="out" range={[0, 0.5]} to={LEAVE}
          className="text-[15px] font-semibold leading-[1.3] text-[var(--nx-ink-2)]">
          {formatDateLine(now)}
        </PinPart>
        <PinPart to={CLOCK} className="-ml-[3px]">
          <h1 className="nx-num m-0 text-[66px] font-bold leading-none tracking-[-2.5px]">{localTime(now)}</h1>
        </PinPart>
        <PinPart swap="out" range={[0, 0.5]} to={LEAVE}
          className="text-[15px] leading-[1.4] text-[var(--nx-ink-2)]">
          <Summary summary={summary} />
        </PinPart>
        <PinPart swap="in" range={[0.5, 1]} from={FOLLOW}
          className={`${PIN_LINE} left-[22px] gap-[10px]`}>
          {/* 给缩小后的时钟占位 */}
          <span aria-hidden="true" className="nx-num invisible text-[24px] font-bold leading-none tracking-[-0.6px]">
            {localTime(now)}
          </span>
          <span className="leading-[1.3]">{formatDateLine(now)}</span>
        </PinPart>
        {summary && summary.total > 0 && (
          <PinPart swap="in" range={[0.5, 1]} from={{ y: 8, opacity: 0 }}
            className={`${PIN_LINE} right-[22px] gap-[6px]`}>
            今天
            <span className="flex text-[var(--nx-ink)]">
              <ProgressBadge done={summary.done} total={summary.total} />
            </span>
          </PinPart>
        )}
      </PinHeader>
      <Heatmap model={heatmap} />
    </>
  );
}
