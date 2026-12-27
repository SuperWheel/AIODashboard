import { memo } from "react";
import type { TagFilter } from "../model/groups";
import { GlideThumb } from "../motion";
import "./tagFilter.css";

function Pill({
  id, label, count, color, active, onClick,
}: {
  id: string;
  label: string;
  count: number;
  color?: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      data-press="button"
      data-thumb-key={id}
      aria-label={`${label}，还有 ${count} 件`}
      aria-pressed={active}
      onClick={onClick}
      className="flex h-[44px] flex-none items-center"
    >
      <span
        className={`flex h-[38px] items-center gap-[6px] rounded-[19px] border px-[14px] text-[15px] leading-none font-semibold ${
          active ? "border-transparent text-white" : "border-white/90 bg-white/[0.62]"
        }`}
      >
        {color && (
          <span
            aria-hidden="true"
            className="size-[8px] rounded-full"
            style={{ background: active ? "#fff" : color }}
          />
        )}
        {label}
        <span
          className={`nx-num text-[13px] font-semibold ${active ? "text-white/85" : "text-[var(--nx-ink-3)]"}`}
        >
          {count}
        </span>
      </span>
    </button>
  );
}

interface TagFilterProps {
  all: number;
  tags: TagFilter[];
  selected: string | null;
  onSelect: (tagId: string | null) => void;
}

/** 轮询返回新对象时，不让滑块把横向滚动位置拉回选中项。 */
export default memo(function TagFilterBar({ all, tags, selected, onSelect }: TagFilterProps) {
  const fade = "linear-gradient(90deg, #000 84%, transparent)";
  return (
    <GlideThumb
      role="navigation"
      aria-label="按标签筛选"
      activeKey={selected ?? ""}
      thumbClassName="nx-tag-thumb"
      className="nx-scroll -mx-[22px] -mt-[8px] -mb-[22px] flex flex-none gap-[8px] overflow-x-auto overscroll-x-contain pt-[4px] pr-[62px] pb-[18px] pl-[22px]"
      style={{ maskImage: fade, WebkitMaskImage: fade }}
    >
      <Pill id="" label="全部" count={all} active={selected === null} onClick={() => onSelect(null)} />
      {tags.map(({ tag, open }) => (
        <Pill
          key={tag.id}
          id={tag.id}
          label={tag.name}
          count={open}
          color={tag.color}
          active={selected === tag.id}
          onClick={() => onSelect(tag.id)}
        />
      ))}
    </GlideThumb>
  );
}, (a, b) => a.selected === b.selected && a.all === b.all && a.onSelect === b.onSelect &&
  a.tags.length === b.tags.length && a.tags.every(({ tag, open }, i) => {
    const next = b.tags[i];
    return next.open === open && next.tag.id === tag.id && next.tag.name === tag.name && next.tag.color === tag.color;
  }));
