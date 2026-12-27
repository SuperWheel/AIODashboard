import type { RefObject } from "react";
import { DURATION, FlipList, Presence } from "../motion";
import { Close } from "../home/icons";
import type { RowKey } from "./catalog";
import { GroupIcon, SearchIcon } from "./icons";
import { CARD, RowArrow, RowValue } from "./rows";
import type { SearchHit, Segment } from "./match";

export function SearchBox({
  query,
  inputRef,
  onChange,
  onExit,
}: {
  query: string;
  inputRef: RefObject<HTMLInputElement>;
  onChange: (query: string) => void;
  onExit: () => void;
}) {
  const active = query !== "";
  return (
    <div className="flex flex-none items-center gap-[10px]">
      <label
        className={`nx-glass box-border flex h-[46px] min-w-0 flex-1 items-center gap-[8px] rounded-[23px] px-[16px] ${active ? "text-[var(--aci)]" : "text-[var(--nx-ink-3)]"}`}
        style={
          active
            ? {
                boxShadow:
                  "0 0 0 2px color-mix(in srgb, var(--ac) 55%, #fff), 0 10px 30px rgb(24 39 75 / 0.07)",
              }
            : undefined
        }
      >
        <SearchIcon />
        <input
          ref={inputRef}
          type="text"
          inputMode="search"
          enterKeyHint="search"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-label="搜索设置"
          placeholder="搜索设置"
          value={query}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape") onExit();
            // 收起手机键盘，好看到下面的结果
            if (e.key === "Enter") e.currentTarget.blur();
          }}
          className="h-full min-w-0 flex-1 bg-transparent p-0 text-[16px] text-[var(--nx-ink)] caret-[var(--aci)] outline-none! placeholder:text-[var(--nx-ink-3)]"
        />
      </label>
      <Presence
        as="button"
        open={active}
        preset="scale"
        data-press="icon"
        type="button"
        aria-label="退出搜索"
        onClick={onExit}
        className="nx-btn-quiet flex size-[46px] flex-none items-center justify-center rounded-full"
        style={{ boxShadow: "inset 0 1px 0 rgb(255 255 255 / 0.7)" }}
      >
        <Close size={20} strokeWidth={2.2} />
      </Presence>
    </div>
  );
}

function Marked({ segments }: { segments: Segment[] }) {
  return (
    <>
      {segments.map((s, i) =>
        s.hit ? (
          <mark
            key={i}
            className="-mx-px rounded-[4px] bg-[color-mix(in_srgb,var(--ac)_16%,#fff)] px-[2px] font-bold text-[var(--aci)]"
          >
            {s.text}
          </mark>
        ) : (
          s.text
        ),
      )}
    </>
  );
}

export function SearchResults({
  query,
  hits,
  onJump,
}: {
  query: string;
  hits: SearchHit[];
  onJump: (row: RowKey) => void;
}) {
  if (hits.length === 0) {
    return (
      <Presence as="section" open appear preset="rise"
        aria-live="polite"
        className={`${CARD} items-center gap-[6px] px-[20px] py-[28px] text-center`}
      >
        <p className="m-0 max-w-full truncate text-[16px] leading-[1.4]">没有「{query.trim()}」</p>
        <p className="m-0 text-[13px] leading-[1.4] text-[var(--nx-ink-3)]">换个词试试</p>
      </Presence>
    );
  }
  return (
    <>
      <Presence as="p" open appear
        aria-live="polite"
        className="m-0 mt-[2px] -mb-[4px] flex-none px-[12px] text-[13px] leading-[1.3] text-[var(--nx-ink-3)]"
      >
        找到 {hits.length} 项
      </Presence>
      <Presence as="section" open appear preset="rise" className={CARD}>
        <FlipList moveDelay={DURATION.instant}>
          {hits.map(({ item, name, group, value }) => (
            <button
              key={item.key}
              data-press="row"
              type="button"
              onClick={() => onJump(item.row)}
              className="box-border flex min-h-[62px] w-full items-center gap-[12px] py-[7px] pr-[8px] pl-[10px] text-left"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-[5px]">
                <span className="text-[16px] leading-[1.3]">
                  <Marked segments={name} />
                </span>
                <span className="flex items-center gap-[5px] text-[13px] leading-[1.2] text-[var(--nx-ink-3)]">
                  <GroupIcon group={item.group} size={14} />
                  <span>
                    <Marked segments={group} />
                  </span>
                </span>
              </span>
              {value.length > 0 && (
                <RowValue>
                  <Marked segments={value} />
                </RowValue>
              )}
              <RowArrow />
            </button>
          ))}
        </FlipList>
      </Presence>
    </>
  );
}
