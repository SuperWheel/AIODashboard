import type { RefObject } from "react";
import { Popup } from "../motion";
import { Icon } from "./icons";

const ITEM = "flex h-[46px] w-full items-center gap-[12px] pr-[12px] pl-[14px] text-left text-[16px] leading-none";

/** 长按一条消息弹出的菜单，浮在这条消息上方 8px：助手的靠左，自己发的靠右。 */
export function MessageMenu({
  open,
  anchor,
  side,
  onCopy,
  onSelect,
  onClose,
}: {
  open: boolean;
  anchor: RefObject<HTMLElement>;
  side: "assistant" | "user";
  onCopy(): void;
  onSelect(): void;
  onClose(): void;
}) {
  return (
    <Popup
      open={open}
      onClose={onClose}
      variant="menu"
      label="这条消息"
      anchor={anchor}
      placement={side === "user" ? "top-end" : "top-start"}
      data-press-scope="on"
      className="as-root as-menu box-border w-[184px] rounded-[20px] px-[6px] py-[4px] outline-none"
    >
      <button type="button" role="menuitem" data-press="row" onClick={onCopy} className={ITEM}>
        <span className="flex-1">复制</span>
        <span className="flex text-[#646B78]"><Icon name="copy" size={20} weight={2} /></span>
      </button>
      <button
        type="button"
        role="menuitem"
        data-press="row"
        onClick={onSelect}
        className={`${ITEM} border-t border-[#141821]/6`}
      >
        <span className="flex-1">选择文本</span>
        <span className="flex text-[#646B78]"><Icon name="text" size={20} weight={2} /></span>
      </button>
    </Popup>
  );
}
