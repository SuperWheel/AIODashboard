import { useLayoutEffect, useRef } from "react";
import { DURATION } from "../motion/tokens";
import { Icon } from "./icons";
import "./composer-action.css";

export type ComposerMode = "add" | "stop" | "send";

const LABEL: Record<ComposerMode, string> = { add: "添加图片或链接", stop: "停止", send: "发送" };

export const composerMode = (text: string, replying: boolean): ComposerMode =>
  text.trim() ? "send" : replying ? "stop" : "add";

/**
 * 同一个位置换了用途，手可能还没反应过来：连点两下发送会把刚发出的停掉，
 * 正要点停止时恰好答完又会打开新建面板。
 */
export const tooSoon = (mode: ComposerMode, sinceChange: number) =>
  mode !== "send" && sinceChange < DURATION.clickGuard;

/** 输入框右边那枚 40px 圆钮 */
export function ComposerAction({ mode, onAdd, onStop, onSend }: {
  mode: ComposerMode;
  onAdd?(): void;
  onStop(): void;
  onSend(): void;
}) {
  const shown = useRef(mode);
  const changedAt = useRef(-Infinity);
  useLayoutEffect(() => {
    if (shown.current === mode) return;
    shown.current = mode;
    changedAt.current = performance.now();
  }, [mode]);
  return (
    <button
      type="button"
      data-press="button"
      aria-label={LABEL[mode]}
      // 按下时先不失焦：键盘一收页面就变高，手指抬起时按钮已经不在原处
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        if (tooSoon(mode, performance.now() - changedAt.current)) return;
        if (mode === "send") onSend();
        else if (mode === "stop") onStop();
        else onAdd?.();
      }}
      className={`as-action size-[40px] flex-none rounded-full ${mode === "send" ? "as-btn-solid" : "as-btn-add"}`}
    >
      <span data-on={mode === "add" || undefined}><Icon name="plus" size={18} weight={2.4} /></span>
      <span data-on={mode === "stop" || undefined}><i aria-hidden="true" className="as-stop" /></span>
      <span data-on={mode === "send" || undefined}><Icon name="enter" size={18} weight={2.4} /></span>
    </button>
  );
}
