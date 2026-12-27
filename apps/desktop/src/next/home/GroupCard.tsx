import type { ReactNode } from "react";
import { Presence } from "../motion";

const badge =
  "nx-num box-border inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-[11px] px-[7px] text-[12px] font-bold";

/** 标题旁的数字。late 是延期那组的红底。 */
export function CountBadge({ count, late }: { count: number; late?: boolean }) {
  return (
    <span
      aria-label={`${count} 件`}
      className={`${badge} ${
        late
          ? "bg-[color-mix(in_srgb,var(--nx-late-box)_13%,#fff)] text-[var(--nx-late)]"
          : "bg-[rgb(20_24_33/0.06)]"
      }`}
    >
      {count}
    </span>
  );
}

/** 「已完成/总数」 */
export function ProgressBadge({ done, total }: { done: number; total: number }) {
  return (
    <span
      aria-label={`已完成 ${done} 件，共 ${total} 件`}
      className={`${badge} bg-[rgb(20_24_33/0.06)]`}
    >
      <span className="text-[var(--aci)]">{done}</span>
      <span className="px-px text-[var(--nx-ink-3)]">/</span>
      {total}
    </span>
  );
}

interface GroupCardProps {
  title: ReactNode;
  badge?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
}

/** 白玻璃大卡片：一行标题，下面放内容。 */
export default function GroupCard(props: GroupCardProps) {
  return <GroupPresence open {...props} />;
}

export function GroupPresence({
  open, appear, title, badge: count, action, children,
}: GroupCardProps & { open: boolean; appear?: boolean }) {
  return (
    <Presence as="section" open={open} appear={appear} className="nx-glass flex flex-none flex-col rounded-[28px] p-[10px]">
      <div className="flex min-h-9 items-center gap-2 pl-2">
        <h2 className="m-0 text-[19px] leading-[1.2] font-bold">{title}</h2>
        {count}
        <span className="flex-1" />
        {action}
      </div>
      {children}
    </Presence>
  );
}
