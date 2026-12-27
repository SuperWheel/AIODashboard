import { useEffect, useRef, type KeyboardEvent } from "react";
import { CalendarCompute, CalendarJump, Search } from "./icons";

export type MoreAction = "search" | "jump" | "compute";

export const MORE_ITEMS = [
  { key: "search", label: "搜索日程", Icon: Search },
  { key: "jump", label: "日期跳转", Icon: CalendarJump },
  { key: "compute", label: "日期推算", Icon: CalendarCompute },
] as const;

export default function MoreMenu({ onPick, onClose }: {
  onPick: (action: MoreAction) => void;
  onClose: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    menu.current?.focus({ preventScroll: true });
  }, []);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      onClose();
      return;
    }
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const items = [...menu.current!.querySelectorAll("button")];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    items[at < 0 ? (step > 0 ? 0 : items.length - 1) : (at + step + items.length) % items.length].focus();
  };

  return (
    <div className="absolute inset-0 z-30" onKeyDown={onKeyDown}>
      <div aria-hidden="true" className="absolute inset-0" onClick={onClose} />
      <div
        ref={menu}
        tabIndex={-1}
        role="menu"
        aria-label="更多"
        className="cal-menu absolute right-[22px] top-[calc(var(--nx-top)+54px)] box-border w-[190px] rounded-[20px] px-1.5 py-1 outline-none!"
      >
        {MORE_ITEMS.map(({ key, label, Icon }, i) => (
          <button
            key={key}
            type="button"
            role="menuitem"
            onClick={() => onPick(key)}
            className={`box-border flex h-[50px] w-full items-center gap-3 border-0 bg-transparent px-3 text-left text-[16px] leading-none ${i < 2 ? "shadow-[inset_0_-1px_0_var(--nx-line)]" : ""}`}
          >
            <span className="flex flex-none text-[var(--nx-ink-2)]"><Icon size={20} /></span>
            <span>{label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
