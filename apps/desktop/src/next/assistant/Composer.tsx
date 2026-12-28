import { useEffect, useLayoutEffect, useRef } from "react";
import { Icon } from "./icons";
import { usePress } from "./usePress";
import type { PressOutput } from "./gesture";

interface Props {
  value: string;
  /** 为真时聚焦一次，并把光标放到末尾 */
  focus: boolean;
  onFocused(): void;
  historyOpen: boolean;
  /** 听写时整行隐藏但保留，避免丢掉手指下的元素 */
  hidden: boolean;
  /** 文字超过一行时，输入框比一行高出多少 px */
  onGrow(extra: number): void;
  onChange(value: string): void;
  onSubmit(): void;
  onHistory(): void;
  onAdd?(): void;
  onVoice(output: Exclude<PressOutput, { type: "tap" }>): void;
}

const LINE = 21;
const MAX_HEIGHT = LINE * 5;

export function Composer(props: Props) {
  const { value, focus, historyOpen, hidden, onFocused, onGrow } = props;
  const input = useRef<HTMLTextAreaElement>(null);
  const press = usePress((output) => {
    if (output.type === "tap") {
      input.current?.focus();
      return;
    }
    if (output.type === "hold") input.current?.blur();
    props.onVoice(output);
  });

  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = `${LINE}px`;
    const height = Math.min(el.scrollHeight, MAX_HEIGHT);
    el.style.height = `${height}px`;
    onGrow(height - LINE);
  }, [value, onGrow]);

  useEffect(() => {
    const el = input.current;
    if (!focus || !el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
    el.scrollTop = el.scrollHeight;
    onFocused();
  }, [focus, onFocused]);

  const ready = value.trim() !== "";
  /** 发送并收起键盘。先失焦再发：没选完的词会在失焦时落定，等清空之后才落定就会留在输入框里 */
  function submit() {
    if (!ready) return;
    input.current?.blur();
    props.onSubmit();
  }

  return (
    <div
      className="absolute right-[16px] bottom-[28px] left-[16px] flex items-end gap-[10px]"
      style={{
        opacity: hidden ? 0 : 1,
        pointerEvents: hidden ? "none" : "auto",
        transition: "opacity 120ms ease",
      }}
    >
      <button
        type="button"
        aria-label="以前的会话"
        aria-pressed={historyOpen}
        onClick={props.onHistory}
        className="as-glass as-rise flex size-[54px] flex-none items-center justify-center rounded-full"
        style={
          historyOpen
            ? {
                background: "color-mix(in srgb, var(--as-ac) 16%, #fff)",
                color: "var(--as-aci)",
              }
            : undefined
        }
      >
        <Icon name="history" size={22} weight={2} />
      </button>
      <div className="as-glass as-rise relative flex min-h-[54px] min-w-0 flex-1 items-end gap-[10px] rounded-[27px] py-[6px] pr-[7px] pl-[20px]">
        <textarea
          ref={input}
          aria-label="告诉助手"
          placeholder="写下来，或长按说话"
          rows={1}
          value={value}
          enterKeyHint="send"
          onChange={(e) => props.onChange(e.target.value)}
          onKeyDown={(e) => {
            // 输入法选词时的回车不是发送。WebKit 先结束组字再派发回车，只能靠 229 认出来
            if (e.key !== "Enter" || e.shiftKey) return;
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            e.preventDefault();
            submit();
          }}
          className="as-scroll my-[9.5px] block h-[21px] min-w-0 flex-1 resize-none border-0 bg-transparent p-0 text-[16px] leading-[21px] outline-none placeholder:text-[#646B78]"
          style={{ caretColor: "var(--as-ac)" }}
        />
        {/* 有文字时让位给系统自带的光标与选词，长按说话只在空输入框上生效 */}
        {value === "" && (
          <div
            {...press}
            aria-hidden="true"
            className="absolute inset-y-0 left-0 right-[50px] cursor-text touch-none rounded-l-[27px] select-none"
            style={{ WebkitTouchCallout: "none" }}
          />
        )}
        <button
          type="button"
          aria-label={ready ? "发送" : "添加图片或链接"}
          // 按下时先不失焦：键盘一收页面就变高，手指抬起时按钮已经不在原处
          onMouseDown={(e) => e.preventDefault()}
          onClick={ready ? submit : props.onAdd}
          className="flex size-[40px] flex-none items-center justify-center rounded-full"
          style={{
            background: ready ? "var(--as-ac)" : "color-mix(in srgb, var(--as-ac) 16%, #fff)",
            color: ready ? "#fff" : "var(--as-aci)",
            transition: "background-color 160ms ease, color 160ms ease",
          }}
        >
          <Icon name={ready ? "enter" : "plus"} size={18} weight={2.4} />
        </button>
      </div>
    </div>
  );
}
