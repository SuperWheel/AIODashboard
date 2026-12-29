import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Collapse, DURATION, EASE, useReducedMotion } from "../motion";
import { ComposerAction, composerMode } from "./ComposerAction";
import { ComposerSheet } from "./ComposerSheet";
import { Icon } from "./icons";
import { LINE, fitComposer } from "./layout";
import { usePress } from "./usePress";
import type { PressOutput } from "./gesture";

interface Props {
  value: string;
  /** 助手正在回复：输入框空着时，加号换成停止 */
  replying: boolean;
  /** 文字上方的附件；没有附件时不传。整屏抽屉里也画一份 */
  tray?(expanded: boolean): ReactNode;
  /** 有附件可发，没有字也能发送 */
  filled?: boolean;
  /** 附件还不能发，点发送只说明原因，不收键盘 */
  held?: boolean;
  /** 加号打开的是菜单，以及菜单现在开着没有。不传时加号直接新建待办 */
  menu?: boolean;
  menuOpen?: boolean;
  /** 为真时聚焦一次，并把光标放到末尾 */
  focus: boolean;
  onFocused(): void;
  historyOpen: boolean;
  /** 听写时整行隐藏但保留，避免丢掉手指下的元素 */
  hidden: boolean;
  /** 输入框比只有一行字时高出多少 px，附件也算在内 */
  onGrow(extra: number): void;
  onChange(value: string): void;
  onSubmit(): void;
  onStop(): void;
  onHistory(): void;
  onAdd?(): void;
  onVoice(output: Exclude<PressOutput, { type: "tap" }>): void;
}

// 测量框和输入框共用排版，避免字宽、内边距或发送钮占位不一致。
const row = "flex min-w-0 items-end gap-[10px] pr-[7px] pl-[20px]";
const text = "as-scroll block min-w-0 resize-none border-0 bg-transparent p-0 text-[16px] leading-[21px]";
const action = "size-[40px] flex-none";

export function Composer(props: Props) {
  const { value, tray, filled = false, held = false, focus, historyOpen, hidden, onFocused, onGrow } = props;
  const reduced = useReducedMotion();
  // 正看着会话列表时留着圆钮，否则没有地方退回对话
  const wide = (value !== "" || tray != null) && !historyOpen;
  const input = useRef<HTMLTextAreaElement>(null);
  const mirror = useRef<HTMLTextAreaElement>(null);
  const sheetInput = useRef<HTMLTextAreaElement>(null);
  const [fit, setFit] = useState(() => fitComposer(LINE));
  const { height, over, grow } = fit;
  const [expanded, setExpanded] = useState(false);
  const caret = useRef<readonly [number, number]>([0, 0]);
  const press = usePress((output) => {
    if (output.type === "tap") {
      input.current?.focus();
      return;
    }
    if (output.type === "hold") input.current?.blur();
    props.onVoice(output);
  });

  const measure = useCallback(() => {
    const el = mirror.current;
    if (!el) return;
    const next = fitComposer(el.scrollHeight);
    setFit(prev => prev.height === next.height && prev.over === next.over ? prev : next);
  }, []);
  useLayoutEffect(measure, [value, wide, measure]);
  // 每帧回报会让整段对话重渲染，还会反复触发贴底滚动。
  const shelf = useRef<HTMLDivElement>(null);
  const [shelfHeight, setShelfHeight] = useState(0);
  const attached = tray != null;
  const extra = grow + (attached ? shelfHeight : 0);
  useLayoutEffect(() => onGrow(extra), [extra, onGrow]);
  // 量的是里面那层，展开收起的过程中高度不变，只报一次
  useLayoutEffect(() => {
    const el = shelf.current;
    if (!attached || !el) return;
    const observer = new ResizeObserver(() => setShelfHeight(el.offsetHeight));
    setShelfHeight(el.offsetHeight);
    observer.observe(el);
    return () => observer.disconnect();
  }, [attached]);

  useLayoutEffect(() => {
    const el = input.current;
    const probe = mirror.current;
    if (!el || !probe) return;
    const observer = new ResizeObserver(entries => {
      for (const { target } of entries) {
        if (target === probe) measure();
        // 折行变化时只跟随末尾光标，编辑中间的文字时保留系统的选区滚动。
        if (target === el && el.selectionStart === el.value.length && el.scrollHeight > el.clientHeight) {
          el.scrollTop = el.scrollHeight;
        }
      }
    });
    observer.observe(probe);
    observer.observe(el);
    return () => observer.disconnect();
  }, [measure]);

  useEffect(() => {
    const el = input.current;
    if (!focus || !el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
    el.scrollTop = el.scrollHeight;
    onFocused();
  }, [focus, onFocused]);

  const ready = value.trim() !== "" || filled;
  /** 发送并收起键盘。先失焦再发：没选完的词会在失焦时落定，等清空之后才落定就会留在输入框里 */
  function submit() {
    if (!ready) return;
    if (!held) input.current?.blur();
    props.onSubmit();
  }

  function expand() {
    const el = input.current;
    if (el) caret.current = [el.selectionStart, el.selectionEnd];
    // 先失焦：没选完的词落定后再带过去；抽屉关掉时也不会自动把焦点还回来，发送后键盘才收得住
    el?.blur();
    setExpanded(true);
  }

  function collapse() {
    const from = sheetInput.current;
    const el = input.current;
    setExpanded(false);
    if (!from || !el) return;
    const { selectionStart, selectionEnd } = from;
    const typing = document.activeElement === from;
    from.blur();
    // 键盘本来开着才接着打字，已经收起的不再弹出来
    if (typing) el.focus({ preventScroll: true });
    el.setSelectionRange(selectionStart, selectionEnd);
  }

  function submitExpanded() {
    if (!ready) return;
    sheetInput.current?.blur();
    // 不能发的原因写在小输入框上方，抽屉收起来才看得到
    props.onSubmit();
    setExpanded(false);
  }

  return (
    <div
      className="as-composer absolute right-[16px] bottom-[28px] left-[16px] flex items-end"
      data-wide={wide || undefined}
      data-over={over || undefined}
      style={{
        "--as-resize": `${reduced ? 0 : DURATION.base}ms ${EASE.out}`,
        "--as-fade": `${reduced ? 0 : DURATION.fast}ms ${EASE.out}`,
        opacity: hidden ? 0 : 1,
        pointerEvents: hidden ? "none" : "auto",
        transition: reduced ? "none" : "opacity 120ms ease",
      } as CSSProperties}
    >
      <button
        type="button"
        aria-label="以前的会话"
        aria-pressed={historyOpen}
        tabIndex={wide ? -1 : 0}
        aria-hidden={wide || undefined}
        onClick={props.onHistory}
        className="as-composer-history as-glass as-rise flex size-[54px] flex-none items-center justify-center rounded-full"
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
      <div
        className="as-composer-field as-glass as-rise relative min-w-0 flex-1 overflow-clip rounded-[27px]"
      >
        <Collapse open={attached}>
          <div ref={shelf}>{tray?.(false)}</div>
        </Collapse>
        <div className={`as-composer-row relative min-h-[52px] pb-[6px] ${row} ${over ? "pt-[8px]" : "pt-[6px]"}`}>
          <button
            type="button"
            data-press-scope="on"
            data-press="button"
            aria-label="展开成整屏输入"
            aria-hidden={!over || undefined}
            disabled={!over}
            onMouseDown={(e) => e.preventDefault()}
            onClick={expand}
            className="as-composer-expand absolute top-0 left-1/2 z-1 flex h-[44px] -translate-x-1/2 items-center"
          >
            <span className="as-expand-pill flex h-[34px] items-center gap-[5px] rounded-[17px] pr-[10px] pl-[14px] text-[13px] leading-none font-semibold text-[#2E3542]">
              展开
              <Icon name="up" size={16} weight={2.4} />
            </span>
          </button>
          <div
            className={`as-composer-text relative flex min-w-0 flex-1 items-end mb-[9.5px] ${over ? "mt-0" : "mt-[9.5px]"}`}
            style={{ height }}
          >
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
              className={`${text} h-full w-full outline-none placeholder:text-[#646B78]`}
              // 删除多行时文字和占位符仍贴着底边，不能先跳到原来的第一行。
              style={{ maxHeight: height, caretColor: "var(--as-ac)" }}
            />
          </div>
          {/* 有文字时让位给系统自带的光标与选词，长按说话只在空输入框上生效 */}
          {value === "" && (
            <div
              {...press}
              aria-hidden="true"
              className="absolute inset-y-0 left-0 right-[50px] cursor-text touch-none rounded-l-[27px] select-none"
              style={{ WebkitTouchCallout: "none" }}
            />
          )}
          <ComposerAction
            mode={composerMode(value, props.replying, filled, props.menuOpen)}
            menu={props.menu}
            held={held}
            onAdd={props.onAdd}
            onStop={props.onStop}
            onSend={submit}
          />
        </div>
      </div>
      {/* 只按最终宽度折行，测量时不改正在输入的文本框高度和滚动位置。 */}
      <div aria-hidden="true" className={`as-composer-measure invisible pointer-events-none absolute right-0 bottom-0 border ${row}`}>
        <textarea ref={mirror} readOnly tabIndex={-1} rows={1} value={value} className={`${text} flex-1`} style={{ height: LINE }} />
        <span className={action} />
      </div>
      <ComposerSheet
        open={expanded}
        value={value}
        caret={caret.current}
        input={sheetInput}
        tray={tray?.(true)}
        ready={ready}
        held={held}
        onChange={props.onChange}
        onSubmit={submitExpanded}
        onCollapse={collapse}
      />
    </div>
  );
}
