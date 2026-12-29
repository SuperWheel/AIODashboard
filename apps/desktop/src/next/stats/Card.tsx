import type { ReactNode } from "react";
import { CardFrame, StatNumber } from "./playback";

// 纪录和趋势已拼好日期与单位，只滚动末尾的统计值。
function StatText({ text }: { text: string }) {
  const parts = /^(.*?)(\d+)( (?:件|天|个点))$/.exec(text);
  if (!parts) return text;
  return <>{parts[1]}<StatNumber value={Number(parts[2])} />{parts[3]}</>;
}

/** 白玻璃大卡片：标题在左，一句灰色小结在右，图表直接放进来。 */
export function Card({
  title,
  note,
  children,
}: {
  title: string;
  note?: ReactNode;
  children: ReactNode;
}) {
  return (
    <CardFrame className="nx-glass flex flex-none flex-col gap-[14px] rounded-[28px] p-[16px]">
      <div className="flex items-baseline gap-[8px]">
        <h2 className="m-0 flex-1 text-[17px] leading-[1.2] font-bold">{title}</h2>
        {note && (
          <span className="flex-none text-[13px] leading-[1.2] text-[var(--nx-ink-3)]">
            {typeof note === "string" ? <StatText text={note} /> : note}
          </span>
        )}
      </div>
      {children}
    </CardFrame>
  );
}

export interface Figure {
  label: string;
  /** null = 没有数据，写成「–」 */
  value: number | null;
  unit: string;
}

export function FiguresCard({ figures }: { figures: Figure[] }) {
  return (
    <CardFrame className="nx-glass flex flex-none rounded-[28px] px-[6px] py-[18px]">
      {figures.map(({ label, value, unit }) => (
        <div key={label} className="flex min-w-0 flex-1 flex-col items-center gap-[8px]">
          <span className="text-[13px] leading-none text-[var(--nx-ink-3)]">{label}</span>
          <span className="nx-num text-[30px] leading-none font-bold tracking-[-0.6px]">
            {value === null ? <span aria-label="没有数据">–</span> : (
              <>
                <StatNumber value={value} />
                <span className="ml-[2px] text-[13px] font-semibold tracking-normal text-[var(--nx-ink-2)]">
                  {unit}
                </span>
              </>
            )}
          </span>
        </div>
      ))}
    </CardFrame>
  );
}

/** 「待处理的事项」「今年的纪录」里的一行 */
export function PlainRow({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone: "late" | "quiet" | "record";
}) {
  const record = tone === "record";
  return (
    <li className="flex min-h-[44px] items-center gap-[12px]">
      <span
        className={`min-w-0 flex-1 truncate text-[15px] leading-[1.3] ${record ? "text-[var(--nx-ink-2)]" : ""}`}
      >
        {label}
      </span>
      <span
        className={`nx-num flex-none leading-[1.2] ${
          record
            ? "text-[15px] font-bold"
            : tone === "late"
              ? "text-[13px] font-bold text-[var(--nx-late)]"
              : "text-[13px] font-medium text-[var(--nx-ink-3)]"
        }`}
      >
        <StatText text={value} />
      </span>
    </li>
  );
}

export function PlainRows({ children }: { children: ReactNode }) {
  return <ul className="m-0 -mt-[6px] -mb-[8px] flex list-none flex-col p-0">{children}</ul>;
}

export function HeatLegend({ colors }: { colors: string[] }) {
  return (
    <div
      aria-hidden="true"
      className="flex items-center justify-end gap-[4px] text-[11px] leading-none text-[var(--nx-ink-3)]"
    >
      <span>少</span>
      {colors.map((color) => (
        <span key={color} className="size-[10px] rounded-[3.5px]" style={{ background: color }} />
      ))}
      <span>多</span>
    </div>
  );
}
