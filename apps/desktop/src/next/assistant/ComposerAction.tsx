import { useLayoutEffect, useRef } from "react";
import { DURATION } from "../motion/tokens";
import { Icon } from "./icons";
import { openerProps, takeFocus } from "./menuOpener";
import "./composer-action.css";

export type ComposerMode = "add" | "close" | "stop" | "send";

const LABEL: Record<ComposerMode, string> = {
  add: "添加图片或文件",
  close: "收起菜单",
  stop: "停止",
  send: "发送",
};

/** filled 是输入框里有附件：只有图没有字也能发 */
export const composerMode = (text: string, replying: boolean, filled = false, menu = false): ComposerMode =>
  menu ? "close" : text.trim() || filled ? "send" : replying ? "stop" : "add";

/**
 * 同一个位置换了用途，手可能还没反应过来：连点两下发送会把刚发出的停掉，
 * 正要点停止时恰好答完又会打开新建面板。
 */
export const tooSoon = (mode: ComposerMode, sinceChange: number) =>
  mode !== "send" && sinceChange < DURATION.clickGuard;

/** 输入框右边那枚 40px 圆钮 */
export function ComposerAction({ mode, menu = false, held = false, onAdd, onStop, onSend }: {
  mode: ComposerMode;
  /** 加号打开的是菜单；没有菜单时它直接新建待办 */
  menu?: boolean;
  /** 附件还不能发。仍然点得动，点了说明原因 */
  held?: boolean;
  onAdd?(): void;
  onStop(): void;
  onSend(): void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const shown = useRef(mode);
  const changedAt = useRef(-Infinity);
  useLayoutEffect(() => {
    if (shown.current === mode) return;
    shown.current = mode;
    changedAt.current = performance.now();
  }, [mode]);
  return (
    <button
      ref={button}
      {...openerProps}
      type="button"
      data-press="button"
      aria-label={mode === "add" && !menu ? "新建待办" : LABEL[mode]}
      aria-haspopup={menu && mode === "add" ? "dialog" : undefined}
      aria-expanded={mode === "close" || (menu && mode === "add" ? false : undefined)}
      aria-disabled={(mode === "send" && held) || undefined}
      // 按下时先不失焦：键盘一收页面就变高，手指抬起时按钮已经不在原处
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        if (tooSoon(mode, performance.now() - changedAt.current)) return;
        if (mode === "send") onSend();
        else if (mode === "stop") onStop();
        else {
          if (menu) takeFocus(button.current);
          onAdd?.();
        }
      }}
      className={`as-action size-[40px] flex-none rounded-full ${mode === "send" || mode === "close" ? "as-btn-solid" : "as-btn-add"}`}
    >
      <span data-on={mode === "add" || undefined}><Icon name="plus" size={18} weight={2.4} /></span>
      <span data-on={mode === "close" || undefined}><Icon name="close" size={18} weight={2.4} /></span>
      <span data-on={mode === "stop" || undefined}><i aria-hidden="true" className="as-stop" /></span>
      <span data-on={mode === "send" || undefined}><Icon name="enter" size={18} weight={2.4} /></span>
    </button>
  );
}
