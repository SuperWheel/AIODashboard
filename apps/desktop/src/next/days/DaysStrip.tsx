import { useRef } from "react";
import "./days.css";
import DayChip from "./DayChip";
import { opensAll, pullOffset } from "./gesture";
import { Arrow, KindIcon } from "./icons";
import type { DayView } from "./types";
import { usePullToOpen } from "./usePullToOpen";

export interface DaysStripProps {
  /** 首页要显示的几张，已排好顺序（useDays 的 home） */
  days: DayView[];
  onOpenDay(id: string): void;
  onOpenAll(): void;
}

/**
 * 总览里热力图和「今天」之间的一排。
 * 左右各伸出页面边距 22px，上下伸出 16 / 44px 给投影留位置，所以直接放进总览的纵向列表里即可。
 */
export default function DaysStrip({ days, onOpenDay, onOpenAll }: DaysStripProps) {
  const scroller = useRef<HTMLElement>(null);
  const pull = usePullToOpen(scroller, onOpenAll);
  const ready = opensAll(pull);

  if (days.length === 0) {
    return (
      <section aria-label="特殊日" className="flex-none">
        <button
          type="button"
          className="nx-day flex h-[62px] w-full items-center gap-[10px] rounded-[22px] px-[14px] text-left"
          onClick={onOpenAll}
        >
          <span className="flex gap-[2px] text-[var(--nx-idle)]">
            <KindIcon kind="birthday" size={22} />
            <KindIcon kind="anniversary" size={22} />
            <KindIcon kind="countdown" size={22} />
          </span>
          <span className="flex-1 text-[14px] font-semibold text-[var(--nx-ink-2)]">记一个生日、纪念日或倒数日</span>
          <span className="flex text-[var(--aci)]"><Arrow size={18} /></span>
        </button>
      </section>
    );
  }

  return (
    <section
      ref={scroller}
      aria-label="最近的特殊日"
      className="nx-scroll relative mx-[-22px] mt-[-16px] mb-[-44px] flex-none overflow-x-auto overscroll-x-none"
    >
      {/* 外层撑出滚动范围，内层才跟手位移：位移写在外层会改变可滚动的宽度 */}
      <div className="w-max px-[22px] pt-[16px] pb-[44px]">
        <div
          className="flex gap-[10px]"
          style={{
            transform: pull > 0 ? `translateX(${-pullOffset(pull)}px)` : undefined,
            transition: pull > 0 ? undefined : "transform 220ms ease-out",
          }}
        >
          {days.map((view) => (
            <div key={view.day.id} className="w-[158px] flex-none">
              <DayChip view={view} onOpen={() => onOpenDay(view.day.id)} />
            </div>
          ))}
          <button
            type="button"
            aria-label={ready ? "松手，查看全部特殊日" : "继续拉，查看全部特殊日"}
            className="flex w-[84px] flex-none flex-col items-center justify-center gap-[8px] text-[var(--nx-ink-2)]"
            onClick={onOpenAll}
          >
            <span
              aria-hidden="true"
              className={`flex size-[40px] items-center justify-center rounded-full ${ready ? "nx-btn-primary" : "nx-day-round text-[var(--aci)]!"}`}
            >
              <Arrow size={20} />
            </span>
            <span className="text-center text-[12px] leading-[1.35] font-semibold">
              {ready ? "松手" : "继续拉"}
              <br />
              查看全部
            </span>
          </button>
        </div>
      </div>
    </section>
  );
}
