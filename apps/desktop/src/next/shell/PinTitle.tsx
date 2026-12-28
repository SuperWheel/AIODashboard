import type { ReactNode } from "react";
import { PinPart, type PinPartProps } from "../motion";

/** 页头里三样通用尺寸，都以 46px 高的标题行为准：置顶后行中心从 --nx-top + 23 升到 + 16。 */
export const ROW_LIFT = -7;
export const ROUND_SCALE = 38 / 46;
/** 页头本身的外边距：盖住滚动区左右和顶部的留白 */
export const PIN_BLEED = "-mx-[22px] flex flex-none flex-col px-[22px] pt-[var(--nx-top)]";

/** 一级页面的标题：32px → 24px。 */
export function PinTitle({ children }: { children: ReactNode }) {
  return (
    <PinPart className="min-w-0 flex-1" to={{ y: ROW_LIFT, scale: 24 / 32 }}>
      <h1 className="m-0 text-[32px] leading-[1.1] font-bold tracking-[-0.3px]">{children}</h1>
    </PinPart>
  );
}

/**
 * 标题下面那一整行（统计的范围切换、设置的搜索框）置顶后换成右上角的小号。
 * 两份沿同一条路线往上走，走到半程时一份淡完、另一份接上，看起来是同一个东西收小了。
 */
export const PIN_ROW_OUT: PinPartProps = {
  swap: "out",
  range: [0, 0.5],
  origin: "right center",
  to: { y: -35, scale: 0.9, opacity: 0 },
};

/** 放在标题行里（标题行要 relative）。 */
export function PinCorner({ children }: { children: ReactNode }) {
  return (
    <PinPart
      swap="in"
      range={[0.35, 1]}
      origin="right center"
      from={{ y: 38, scale: 1.19, opacity: 0 }}
      to={{ y: ROW_LIFT }}
      className="absolute inset-y-0 right-0 flex items-center"
    >
      {children}
    </PinPart>
  );
}
