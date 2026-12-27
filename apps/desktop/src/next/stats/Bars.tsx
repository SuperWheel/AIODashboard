import { useLayoutEffect, useRef } from "react";
import { animateTo, DURATION, EASE, useInViewOnce, useReducedMotion } from "../motion";
import { StatNumber, usePlayKey } from "./playback";
import { topIndex } from "./describe";
import { WEEKDAYS, weekdayOrder, type WeekStart } from "./periods";

function useGrowBars(horizontal = false) {
  const ref = useRef<HTMLDivElement>(null);
  const playKey = usePlayKey();
  const reduced = useReducedMotion();
  const visible = useInViewOnce(ref, !reduced, playKey);
  useLayoutEffect(() => {
    if (!ref.current || reduced || !visible) return;
    const bars = horizontal ? [ref.current] : Array.from(ref.current.querySelectorAll("[data-bar]"));
    const handles = bars.map((bar) =>
      animateTo(bar, [{ scale: horizontal ? "0 1" : "1 0" }, {}], {
        duration: DURATION.slow,
        easing: EASE.out,
      }),
    );
    return () => handles.forEach((handle) => handle.cancel());
  }, [horizontal, playKey, reduced, visible]);
  return { ref, "data-mo-wait": visible ? undefined : "" };
}

/** 完成情况：一整条连起来的分段条，下面三列。 */
export function OutcomeBar({
  onTime,
  late,
  open,
}: {
  onTime: number;
  late: number;
  open: number;
}) {
  const parts = [
    { label: "按时完成", count: onTime, color: "var(--ac)" },
    { label: "顺延完成", count: late, color: "color-mix(in srgb, var(--ac) 36%, #fff)" },
    { label: "未完成", count: open, color: "var(--nx-late-box)" },
  ];
  return (
    <>
      <div
        {...useGrowBars(true)}
        aria-hidden="true"
        className="flex h-[12px] origin-left overflow-hidden rounded-[6px] bg-[rgb(20_24_33/0.05)]"
      >
        {parts.map((p) => (
          <span key={p.label} style={{ flex: `${p.count} 0 0`, background: p.color }} />
        ))}
      </div>
      <div className="flex">
        {parts.map((p) => (
          <div key={p.label} className="flex min-w-0 flex-1 flex-col gap-[7px]">
            <span className="flex items-center gap-[6px] text-[13px] leading-none text-[var(--nx-ink-3)]">
              <span
                aria-hidden="true"
                className="size-[8px] flex-none rounded-full"
                style={{ background: p.color }}
              />
              {p.label}
            </span>
            <span className="nx-num pl-[14px] text-[22px] leading-none font-bold tracking-[-0.3px]">
              <StatNumber value={p.count} />
              <span className="ml-[2px] text-[12px] font-semibold tracking-normal text-[var(--nx-ink-2)]">
                件
              </span>
            </span>
          </div>
        ))}
      </div>
    </>
  );
}

/** 最高的柱子画多高 */
const BAR_MAX = 84;

export function WeekdayBars({ averages, weekStart }: { averages: number[]; weekStart: WeekStart }) {
  const top = topIndex(averages);
  const max = Math.max(...averages);
  return (
    <div
      {...useGrowBars()}
      role="img"
      aria-label={`按星期平均每天完成的件数：${averages.map((n, i) => `周${WEEKDAYS[i]} ${n.toFixed(1)}`).join("，")}`}
      className="flex h-[122px] items-end"
    >
      {weekdayOrder(weekStart).map((i) => (
        <div key={i} className="flex min-w-0 flex-1 flex-col items-center gap-[6px]">
          <span className="nx-num text-[11px] leading-none font-bold">
            <StatNumber value={averages[i]} tenths />
          </span>
          <span
            data-bar=""
            className="w-[24px] origin-bottom rounded-[9px_9px_4px_4px]"
            style={{
              height: max > 0 ? Math.max(2, (averages[i] / max) * BAR_MAX) : 2,
              background:
                i === top
                  ? "color-mix(in srgb, var(--ac) 62%, #4a5a66)"
                  : "color-mix(in srgb, var(--ac) 52%, #fff)",
            }}
          />
          <span
            className={`nx-num mt-[2px] text-[12px] leading-none ${
              i === top ? "font-bold text-[var(--aci)]" : "text-[var(--nx-ink-3)]"
            }`}
          >
            {WEEKDAYS[i]}
          </span>
        </div>
      ))}
    </div>
  );
}
