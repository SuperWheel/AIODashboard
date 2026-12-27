import type { ReactNode } from "react";
import type { TagFilter } from "../model/groups";

function Pill({
  label,
  count,
  color,
  active,
  onClick,
  children,
}: {
  label: string;
  count: number;
  color?: string;
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={`${label}，还有 ${count} 件`}
      aria-pressed={active}
      onClick={onClick}
      className="flex h-[44px] flex-none items-center"
    >
      <span
        className={`flex h-[38px] items-center gap-[6px] rounded-[19px] border px-[14px] text-[15px] leading-none font-semibold ${
          active
            ? "border-transparent bg-[color-mix(in_srgb,var(--ac)_62%,#4A5A66)] text-white shadow-[0_6px_14px_rgb(24_39_75/0.12),inset_0_1px_0_rgb(255_255_255/0.3)]"
            : "border-white/90 bg-white/[0.62]"
        }`}
      >
        {color && (
          <span
            aria-hidden="true"
            className="size-[8px] rounded-full"
            style={{ background: active ? "#fff" : color }}
          />
        )}
        {children}
        <span
          className={`nx-num text-[13px] font-semibold ${active ? "text-white/85" : "text-[var(--nx-ink-3)]"}`}
        >
          {count}
        </span>
      </span>
    </button>
  );
}

/** 一行可横滑的标签筛选。右边缘渐隐，提示还能往右滑。 */
export default function TagFilterBar({
  all,
  tags,
  selected,
  onSelect,
}: {
  all: number;
  tags: TagFilter[];
  selected: string | null;
  onSelect: (tagId: string | null) => void;
}) {
  const fade = "linear-gradient(90deg, #000 84%, transparent)";
  return (
    <nav
      aria-label="按标签筛选"
      // 上下留白给选中胶囊的投影，再用负边距抵掉；末尾留出渐隐的宽度，滑到底时最后一枚能看全
      className="nx-scroll -mx-[22px] -mt-[8px] -mb-[22px] flex flex-none gap-[8px] overflow-x-auto overscroll-x-contain pt-[4px] pr-[62px] pb-[18px] pl-[22px]"
      style={{ maskImage: fade, WebkitMaskImage: fade }}
    >
      <Pill label="全部" count={all} active={selected === null} onClick={() => onSelect(null)}>
        全部
      </Pill>
      {tags.map(({ tag, open }) => (
        <Pill
          key={tag.id}
          label={tag.name}
          count={open}
          color={tag.color}
          active={selected === tag.id}
          onClick={() => onSelect(tag.id)}
        >
          {tag.name}
        </Pill>
      ))}
    </nav>
  );
}
