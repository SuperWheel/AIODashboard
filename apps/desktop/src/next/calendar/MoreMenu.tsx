import type { KeyboardEvent } from "react";
import { Popup } from "../motion";
import { CalendarCompute, CalendarJump, Search } from "./icons";

export type MoreAction = "search" | "jump" | "compute";

export const MORE_ITEMS = [
  { key: "search", label: "搜索日程", Icon: Search },
  { key: "jump", label: "日期跳转", Icon: CalendarJump },
  { key: "compute", label: "日期推算", Icon: CalendarCompute },
] as const;

export default function MoreMenu({ anchor, onPick, onClose }: {
  anchor: HTMLElement | null;
  onPick: (action: MoreAction) => void;
  onClose: () => void;
}) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const items = [...event.currentTarget.querySelectorAll("button")];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    items[at < 0 ? (step > 0 ? 0 : items.length - 1) : (at + step + items.length) % items.length].focus();
  };

  return (
    <Popup
      open={!!anchor}
      anchor={anchor}
      onClose={onClose}
      onKeyDown={onKeyDown}
      variant="menu"
      label="更多"
      zIndex={30}
      className="cal-menu box-border w-[190px] rounded-[20px] px-1.5 py-1"
    >
      {MORE_ITEMS.map(({ key, label, Icon }, i) => (
        <button
          key={key}
          type="button"
          role="menuitem"
          data-press="row"
          onClick={() => onPick(key)}
          className={`box-border flex h-[50px] w-full items-center gap-3 border-0 bg-transparent px-3 text-left text-[16px] leading-none ${i < 2 ? "shadow-[inset_0_-1px_0_var(--nx-line)]" : ""}`}
        >
          <span className="flex flex-none text-[var(--nx-ink-2)]"><Icon size={20} /></span>
          <span>{label}</span>
        </button>
      ))}
    </Popup>
  );
}
