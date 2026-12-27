import {
  useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject,
} from "react";
import "./sheet.css";
import { ClearIcon, CloseIcon, NextIcon, SaveIcon } from "./icons";
import type { SheetKind } from "./types";

/** 关掉之后多留一会儿，让收起的过渡放完再卸下。 */
export function usePresence(open: boolean, ms: number): boolean {
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);
  useEffect(() => {
    if (open || !mounted) return;
    const timer = setTimeout(() => setMounted(false), ms);
    return () => clearTimeout(timer);
  }, [open, mounted, ms]);
  return open || mounted;
}

const FOCUSABLE = 'button:not([disabled]), input:not([type="file"]), textarea, [tabindex="0"]';

/**
 * 面板骨架：背后压暗，浅灰底面板从底部升起，左上关闭、右上保存，下面的内容自己滚动。
 * 要放在 `.nx` 容器里、`position: relative` 的手机屏内。
 */
export function Sheet({
  title,
  open = true,
  enter = true,
  canSave,
  saving = false,
  onSave,
  onClose,
  children,
}: {
  title: string;
  open?: boolean;
  /** 切换类型时传 false：面板已经在了，不再升一次 */
  enter?: boolean;
  canSave: boolean;
  saving?: boolean;
  onSave(): void;
  onClose(): void;
  children: ReactNode;
}) {
  const panel = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const previous = document.activeElement;
    panel.current?.focus({ preventScroll: true });
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  const onKeyDown = (event: React.KeyboardEvent) => {
    // 输入法选词时的 Esc 只关候选框
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
    } else if (event.key === "Tab") {
      const items = [...panel.current!.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const edge = event.shiftKey ? items[0] : items[items.length - 1];
      if (document.activeElement === edge || (event.shiftKey && document.activeElement === panel.current)) {
        event.preventDefault();
        (event.shiftKey ? items[items.length - 1] : items[0]).focus();
      }
    }
  };

  const round = "flex size-[44px] flex-none items-center justify-center rounded-full bg-white";
  return (
    <div
      className="nxs-root absolute inset-0 z-[45] overflow-hidden"
      data-state={open ? "in" : "out"}
      data-enter={enter}
    >
      <div
        aria-hidden="true"
        className="nxs-scrim absolute inset-0 bg-[rgb(28_36_46/0.26)] backdrop-blur-[8px]"
      />
      <section
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className="nxs-panel absolute inset-x-0 bottom-0 box-border flex flex-col overflow-hidden rounded-t-[32px] border border-b-0 border-white/90 px-[14px] pt-[8px] text-[var(--nx-ink)] outline-none"
        style={{
          top: "max(54px, calc(env(safe-area-inset-top) + 10px))",
          background: "linear-gradient(180deg, rgb(241 244 246 / 0.95) 0%, rgb(235 239 242 / 0.96) 100%)",
          WebkitBackdropFilter: "blur(34px) saturate(1.4)",
          backdropFilter: "blur(34px) saturate(1.4)",
          boxShadow: "0 -20px 56px rgb(16 24 40 / 0.22), inset 0 1px 0 #fff",
        }}
      >
        <div aria-hidden="true" className="flex h-[8px] flex-none justify-center">
          <span className="h-[5px] w-[36px] rounded-[3px] bg-[rgb(20_24_33/0.18)]" />
        </div>
        <header className="mt-[12px] flex flex-none items-center gap-[10px]">
          <button type="button" aria-label="关闭" onClick={onClose} className={round}>
            <CloseIcon size={20} />
          </button>
          <h2 className="m-0 flex-1 text-center text-[18px] leading-[1.2] font-bold">{title}</h2>
          <button
            type="button"
            aria-label="保存"
            disabled={!canSave || saving}
            onClick={onSave}
            className={`${round} text-[var(--aci)] disabled:cursor-default disabled:text-[#A9AFBA]`}
          >
            <SaveIcon size={22} />
          </button>
        </header>
        <div
          className="nxs-body nx-scroll -mx-[14px] flex min-h-0 flex-1 flex-col gap-[12px] overflow-y-auto overscroll-contain px-[14px] pt-[12px]"
          style={{ paddingBottom: "calc(24px + env(safe-area-inset-bottom))" }}
        >
          {children}
        </div>
      </section>
    </div>
  );
}

const TABS: { kind: SheetKind; label: string }[] = [
  { kind: "event", label: "日程" },
  { kind: "birthday", label: "生日" },
  { kind: "anniversary", label: "纪念日" },
  { kind: "countdown", label: "倒数日" },
];

export function TypeTabs({ value, onChange }: { value: SheetKind; onChange(kind: SheetKind): void }) {
  return (
    <div role="tablist" aria-label="类型" className="flex flex-none gap-[8px]">
      {TABS.map(({ kind, label }) => {
        const active = kind === value;
        return (
          <button
            key={kind}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => !active && onChange(kind)}
            className={`h-[42px] flex-1 rounded-[21px] text-[15px] ${
              active
                ? "bg-[color-mix(in_srgb,var(--ac)_62%,#4A5A66)] font-bold text-white shadow-[0_6px_14px_rgb(24_39_75/0.14)]"
                : "bg-white font-medium text-[var(--nx-ink-2)]"
            }`}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

/** 分组卡片：纯白、圆角 22、无描边无投影。 */
export function Card({ children }: { children: ReactNode }) {
  return <div className="flex flex-none flex-col overflow-hidden rounded-[22px] bg-white">{children}</div>;
}

export function Divider() {
  return <div aria-hidden="true" className="mx-[18px] h-px flex-none bg-[rgb(20_24_33/0.08)]" />;
}

/** 一行：左边加粗标签，右边放胶囊、开关。tall 是特殊日表单的 56 高。 */
export function Row({ label, tall, children }: { label: string; tall?: boolean; children?: ReactNode }) {
  return (
    <div
      className={`box-border flex flex-none items-center gap-[8px] pr-[14px] pl-[18px] ${tall ? "min-h-[56px]" : "min-h-[52px]"}`}
    >
      <span className="flex-1 text-[16px] leading-[1.3] font-semibold whitespace-nowrap">{label}</span>
      {children}
    </div>
  );
}

/** 整行可点、右边写取值和箭头的行；展开时箭头朝下。 */
export function ValueRow({
  label, value, open, tall, onClick,
}: {
  label: string;
  value: string;
  open: boolean;
  tall?: boolean;
  onClick(): void;
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onClick}
      className={`box-border flex w-full flex-none items-center gap-[8px] pr-[14px] pl-[18px] text-left -outline-offset-2! ${tall ? "min-h-[56px]" : "min-h-[52px]"}`}
    >
      <span className="flex-1 text-[16px] leading-[1.3] font-semibold whitespace-nowrap">{label}</span>
      <span className={`min-w-0 truncate text-[15px] leading-[1.3] ${open ? "text-[var(--aci)]" : "text-[var(--nx-ink-2)]"}`}>
        {value}
      </span>
      <span
        aria-hidden="true"
        className={`-mr-[2px] flex text-[var(--nx-ink-3)] transition-transform duration-200 ${open ? "rotate-90" : ""}`}
      >
        <NextIcon size={18} />
      </span>
    </button>
  );
}

/** 取值胶囊。placeholder 为真时是灰字占位；open 时变主题色浅底。 */
export function Pill({
  children, open, placeholder, label, onClick,
}: {
  children: ReactNode;
  open?: boolean;
  placeholder?: boolean;
  label?: string;
  onClick(): void;
}) {
  const tone = open
    ? "bg-[color-mix(in_srgb,var(--ac)_15%,#fff)] text-[var(--aci)] font-semibold"
    : placeholder
      ? "bg-[#F1F3F6] text-[#8A919D] font-medium"
      : "bg-[#EEF1F4] text-[var(--nx-ink)] font-semibold";
  return (
    <button
      type="button"
      aria-label={label}
      aria-expanded={open ?? false}
      onClick={onClick}
      className={`nx-num h-[36px] flex-none rounded-[18px] px-[13px] text-[15px] leading-none whitespace-nowrap ${tone}`}
    >
      {children}
    </button>
  );
}

/** 虚线胶囊：「+ 链接」「+ 图片」「+ 新标签」。 */
export function AddPill({
  children, open, small, onClick,
}: {
  children: ReactNode;
  open?: boolean;
  small?: boolean;
  onClick(): void;
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onClick}
      className={`nx-num box-border flex-none rounded-[18px] border-[1.5px] border-dashed px-[12px] text-[14px] leading-none font-semibold whitespace-nowrap ${small ? "h-[34px]" : "h-[36px]"} ${open ? "border-[var(--aci)] text-[var(--aci)]" : "border-[#C3C9D2] text-[var(--nx-ink-3)]"}`}
    >
      {children}
    </button>
  );
}

export function ClearButton({ label, onClick }: { label: string; onClick(): void }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="-mr-[6px] flex h-[36px] w-[32px] flex-none items-center justify-center text-[var(--nx-ink-3)]"
    >
      <ClearIcon size={16} />
    </button>
  );
}

export function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange(on: boolean): void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative mr-[2px] h-[30px] w-[50px] flex-none rounded-[15px] transition-colors duration-200 ${checked ? "bg-[color-mix(in_srgb,var(--ac)_62%,#4A5A66)]" : "bg-[#DDE1E7]"}`}
    >
      <span
        className={`absolute top-[3px] left-[3px] size-[24px] rounded-full bg-white shadow-[0_2px_5px_rgb(24_39_75/0.22)] transition-transform duration-200 ${checked ? "translate-x-[20px]" : ""}`}
      />
    </button>
  );
}

// React 18 的类型里还没有 inert
const INERT = { inert: "" };

/** 展开在某一行下面的内容：上面一条细线，后面还有行时下面也有一条。 */
export function Reveal({ open, last, children }: { open: boolean; last?: boolean; children: ReactNode }) {
  const mounted = usePresence(open, 180);
  const box = useRef<HTMLDivElement>(null);
  // 展开后超出屏幕底部时，把它滚进来
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => box.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 230);
    return () => clearTimeout(timer);
  }, [open]);
  if (!mounted) return null;
  return (
    <div ref={box} className="nxs-reveal flex-none scroll-my-[16px]" data-state={open ? "in" : "out"} {...(!open && INERT)}>
      <div>
        <Divider />
        {children}
        {!last && <Divider />}
      </div>
    </div>
  );
}

/** 一组可换行的选项胶囊，二级选择都用它。 */
export function Choices<T>({
  label, options, isOn, onPick,
}: {
  label: string;
  options: { value: T; text: string }[];
  isOn(value: T): boolean;
  onPick(value: T): void;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-[8px] px-[18px] py-[12px]">
      {options.map(({ value, text }) => (
        <ChoicePill key={text} on={isOn(value)} onClick={() => onPick(value)}>
          {text}
        </ChoicePill>
      ))}
    </div>
  );
}

export function ChoicePill({ on, onClick, children }: { on: boolean; onClick(): void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`h-[32px] flex-none rounded-[16px] px-[14px] text-[14px] leading-none font-semibold whitespace-nowrap ${on ? "bg-[color-mix(in_srgb,var(--ac)_15%,#fff)] text-[var(--aci)]" : "bg-[#EEF1F4] text-[var(--nx-ink)]"}`}
    >
      {children}
    </button>
  );
}

/** 二级选择里的一行文字输入，可以带一个右边的按钮。 */
export function LineField({
  label, value, onChange, placeholder, onSubmit, action, disabled, maxLength, inputMode, autoFocus,
}: {
  label: string;
  value: string;
  onChange(text: string): void;
  placeholder: string;
  /** 按回车或点右边按钮 */
  onSubmit?(): void;
  action?: string;
  disabled?: boolean;
  maxLength?: number;
  inputMode?: "url" | "text";
  autoFocus?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (autoFocus) input.current?.focus({ preventScroll: true });
  }, [autoFocus]);
  return (
    <div className="flex items-center gap-[8px]">
      <span className="nxs-field flex h-[40px] min-w-0 flex-1 items-center rounded-[14px] bg-[#EEF1F4] px-[13px]">
        <input
          ref={input}
          aria-label={label}
          value={value}
          placeholder={placeholder}
          maxLength={maxLength}
          inputMode={inputMode}
          autoCapitalize="none"
          enterKeyHint="done"
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            e.preventDefault();
            onSubmit?.();
          }}
          className="w-full min-w-0 bg-transparent text-[16px] leading-[1.3]"
        />
      </span>
      {action && (
        <button
          type="button"
          disabled={disabled}
          onClick={onSubmit}
          className="h-[36px] flex-none rounded-[18px] bg-[#EEF1F4] px-[14px] text-[14px] font-semibold text-[var(--aci)] disabled:cursor-default disabled:text-[#A9AFBA]"
        >
          {action}
        </button>
      )}
    </div>
  );
}

/** 高度跟着内容长的多行输入，单行时就是一行高。 */
export function GrowingText({
  label, value, onChange, placeholder, className,
}: {
  label: string;
  value: string;
  onChange(text: string): void;
  placeholder: string;
  className: string;
}) {
  const area = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return (
    <textarea
      ref={area}
      rows={1}
      aria-label={label}
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      className={`block w-full resize-none overflow-hidden bg-transparent ${className}`}
    />
  );
}

/** 同一时间只展开一处；再点一次收起。 */
export function useAccordion<T extends string>(initial: T | null = null) {
  const [current, setCurrent] = useState<T | null>(initial);
  const toggle = useCallback((key: T) => setCurrent((now) => (now === key ? null : key)), []);
  return { current, toggle, set: setCurrent };
}

/** 拖动取值：按下和移动时给出指针在元素里的相对位置（0–1）。 */
export function useDragRatio(ref: RefObject<HTMLElement | null>, onMove: (x: number, y: number) => void) {
  const report = (event: React.PointerEvent) => {
    const box = ref.current!.getBoundingClientRect();
    const ratio = (at: number, start: number, size: number) => Math.min(Math.max((at - start) / size, 0), 1);
    onMove(ratio(event.clientX, box.left, box.width), ratio(event.clientY, box.top, box.height));
  };
  return {
    onPointerDown(event: React.PointerEvent) {
      event.currentTarget.setPointerCapture(event.pointerId);
      report(event);
    },
    onPointerMove(event: React.PointerEvent) {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) report(event);
    },
  };
}
