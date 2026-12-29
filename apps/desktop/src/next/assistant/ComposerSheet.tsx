import { useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { BottomSheet } from "../motion";
import { Icon } from "./icons";

/** 整屏输入抽屉。和「新建待办」是同一种，只是更透，背后的对话压得更浅。 */
export function ComposerSheet({
  open,
  value,
  caret,
  input,
  tray,
  ready,
  held,
  onChange,
  onSubmit,
  onCollapse,
}: {
  open: boolean;
  value: string;
  /** 从小输入框接过来的选区 */
  caret: readonly [number, number];
  input: RefObject<HTMLTextAreaElement>;
  /** 和文字一起发的附件 */
  tray?: ReactNode;
  /** 有内容可发 */
  ready: boolean;
  /** 附件还不能发。仍然点得动，点了说明原因 */
  held: boolean;
  onChange(value: string): void;
  onSubmit(): void;
  onCollapse(): void;
}) {
  const from = useRef(caret);
  from.current = caret;
  useLayoutEffect(() => {
    if (open) input.current?.setSelectionRange(...from.current);
  }, [open, input]);
  return (
    <BottomSheet
      label="整屏输入"
      open={open}
      onClose={onCollapse}
      initialFocusRef={input}
      zIndex={45}
      data-press-scope="on"
      scrimClassName="as-sheet-scrim"
      className="as-root as-sheet box-border flex flex-col gap-[12px] overflow-hidden px-[14px] pt-[8px] outline-none"
      style={{ top: "max(54px, calc(var(--nx-safe-t, 0px) + 10px))" }}
    >
      <div aria-hidden="true" className="flex h-[8px] flex-none touch-pan-x justify-center">
        <span className="h-[5px] w-[36px] rounded-[3px] bg-[#141821]/18" />
      </div>
      <div className="flex flex-none touch-pan-x">
        <button
          type="button"
          data-press="icon"
          aria-label="收回输入框"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onCollapse}
          className="as-sheet-back flex size-[44px] flex-none items-center justify-center rounded-full text-[#141821]"
        >
          <Icon name="down" size={22} weight={2.4} />
        </button>
      </div>
      {tray && <div className="-mx-[14px] flex-none touch-pan-x">{tray}</div>}
      <textarea
        ref={input}
        aria-label="告诉助手"
        placeholder="写下来"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="as-scroll min-h-0 flex-1 resize-none overflow-y-auto overscroll-contain border-0 bg-transparent px-[8px] pt-[2px] pb-0 text-[17px] leading-[27px] outline-none placeholder:text-[#646B78]"
        style={{ caretColor: "var(--as-ac)" }}
      />
      <div
        className="flex flex-none touch-pan-x justify-end px-[2px]"
        style={{ paddingBottom: "max(12px, var(--nx-safe-b, 0px))" }}
      >
        <button
          type="button"
          data-press="button"
          disabled={!ready}
          aria-disabled={held || undefined}
          // 和小输入框一样：按下时先不失焦，键盘一收按钮就不在原处了
          onMouseDown={(e) => e.preventDefault()}
          onClick={onSubmit}
          className="as-btn-solid flex h-[44px] flex-none items-center justify-center gap-[6px] rounded-[22px] pr-[18px] pl-[16px] text-[15px] font-bold disabled:cursor-default disabled:opacity-45 aria-disabled:opacity-45"
        >
          <Icon name="enter" size={18} weight={2.4} />
          发送
        </button>
      </div>
    </BottomSheet>
  );
}
