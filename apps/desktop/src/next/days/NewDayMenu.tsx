import { Popup } from "../motion";
import { KindIcon } from "./icons";
import { KIND_LABEL } from "./text";
import type { DayKind } from "./types";

const KINDS: DayKind[] = ["birthday", "anniversary", "countdown"];

/** 点「+」弹出的菜单，挂在右上角按钮下面。 */
export default function NewDayMenu({ anchor, onPick, onClose }: {
  anchor: HTMLButtonElement | null;
  onPick(kind: DayKind): void;
  onClose(): void;
}) {
  return (
    <Popup
      open={anchor !== null}
      variant="menu"
      anchor={anchor}
      placement="bottom-end"
      label="新建"
      zIndex={30}
      onClose={onClose}
      onKeyDown={(e) => {
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        e.preventDefault();
        const items = Array.from(e.currentTarget.querySelectorAll("button"));
        const at = items.indexOf(document.activeElement as HTMLButtonElement);
        const step = e.key === "ArrowDown" ? 1 : -1;
        items[at < 0 ? (step > 0 ? 0 : items.length - 1) : (at + step + items.length) % items.length]?.focus();
      }}
      className="nx-day-menu box-border w-[190px] rounded-[20px] px-[6px] py-[4px]"
    >
      {KINDS.map((kind, i) => (
        <button
          key={kind}
          type="button"
          role="menuitem"
          data-press="row"
          className={`box-border flex h-[50px] w-full items-center gap-[12px] px-[12px] text-left text-[16px] leading-none ${i < KINDS.length - 1 ? "shadow-[inset_0_-1px_0_rgb(20_24_33/0.07)]" : ""}`}
          onClick={() => onPick(kind)}
        >
          <span aria-hidden="true" className="flex text-[var(--nx-ink-2)]"><KindIcon kind={kind} size={22} /></span>
          {KIND_LABEL[kind]}
        </button>
      ))}
    </Popup>
  );
}
