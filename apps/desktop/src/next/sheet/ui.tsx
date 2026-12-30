import {
  Children, createContext, startTransition, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState,
  type MouseEvent, type ReactNode, type RefObject, type SetStateAction,
} from "react";
import { BottomSheet, ChevronTurn, Collapse, GlideThumb, SwitchKnob, useReducedMotion } from "../motion";
import "./sheet.css";
import { ClearIcon, CloseIcon, NextIcon, SaveIcon } from "./icons";
import type { TodoKind } from "../api/types";
import type { SheetKind } from "./types";

const MarkEdited = createContext(() => {});

// 选择器、开关和滚轮也会改值，不能只靠输入事件判断有没有草稿。
export function useSheetValue<T>(initial: () => T) {
  const markEdited = useContext(MarkEdited);
  const [value, setValue] = useState(initial);
  const update = useCallback((next: SetStateAction<T>) => {
    markEdited();
    setValue(next);
  }, [markEdited]);
  return [value, update] as const;
}

const BodyReady = createContext(true);
// 标题会随类型变，弹层的名字跟着标题走
const TitleId = createContext<string | undefined>(undefined);

// 跟抽屉一起挂载，切换表单时不重新等待进场。
function SheetEntrance({ defer, children }: { defer: boolean; children: ReactNode }) {
  const reduced = useReducedMotion();
  const [complete, setComplete] = useState(() => typeof window === "undefined" || reduced || !defer);
  useEffect(() => {
    if (complete) return;
    // 第一次回调仍可能在首帧绘制前。
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => startTransition(() => setComplete(true)));
    });
    return () => cancelAnimationFrame(frame);
  }, [complete]);
  return <BodyReady.Provider value={complete || reduced || !defer}>{children}</BodyReady.Provider>;
}

export function Sheet({ open = true, title, onClose, children, deferBody = true }: {
  deferBody?: boolean;
  open?: boolean;
  title: string;
  onClose(): void;
  children: ReactNode;
}) {
  const id = useId();
  const titleId = useId();
  const [touched, setTouched] = useState(false);
  const markEdited = useCallback(() => setTouched(true), []);
  if (!open && touched) setTouched(false);

  // 禁止误触遮罩和下拉丢稿时，BottomSheet 也会禁掉 Esc。仅恢复本面板内原有的 Esc。
  useEffect(() => {
    if (!open || !touched) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || !(event.target instanceof Node)) return;
      if (document.getElementById(id)?.contains(event.target)) onClose();
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [open, touched, id, onClose]);

  return (
    <BottomSheet
      id={id}
      label={title}
      aria-labelledby={titleId}
      open={open}
      onClose={onClose}
      dismissible={!touched}
      zIndex={45}
      className="nxs-panel box-border flex flex-col overflow-hidden px-[14px] pt-[8px] text-[var(--nx-ink)]"
      style={{ top: "max(54px, calc(env(safe-area-inset-top) + 10px))" }}
      // 小抽屉也在这棵组件树里，它的选项确定前不算改动
      onChangeCapture={(e) => e.currentTarget.contains(e.target as Node) && markEdited()}
    >
      <MarkEdited.Provider value={markEdited}>
        <TitleId.Provider value={titleId}>
          <SheetEntrance defer={deferBody}>{children}</SheetEntrance>
        </TitleId.Provider>
      </MarkEdited.Provider>
    </BottomSheet>
  );
}

export function sheetItems(children: ReactNode, ready: boolean) {
  // 两次都用同一套 key，补挂时保留前两项的输入和焦点。
  const items = Children.toArray(children);
  return ready ? items : items.slice(0, 2);
}

export function SheetContent({ title, switcher, canSave, saving, onSave, onClose, children }: {
  title: string;
  /** 放在标题的位置，标题只留给读屏 */
  switcher?: ReactNode;
  canSave: boolean;
  saving?: boolean;
  onSave(): void;
  onClose(): void;
  children: ReactNode;
}) {
  const ready = useContext(BodyReady);
  const titleId = useContext(TitleId);
  const round = "flex size-[44px] flex-none items-center justify-center rounded-full bg-white";
  return (
    <>
      <div aria-hidden="true" className="flex h-[8px] flex-none touch-pan-x justify-center">
        <span className="h-[5px] w-[36px] rounded-[3px] bg-[rgb(20_24_33/0.18)]" />
      </div>
      <header className="mt-[12px] flex flex-none touch-pan-x items-center gap-[10px]">
        <button type="button" data-press="icon" aria-label="关闭" onClick={onClose} className={round}>
          <CloseIcon size={20} />
        </button>
        <h2 id={titleId} className={switcher ? "sr-only" : "m-0 flex-1 text-center text-[18px] leading-[1.2] font-bold"}>{title}</h2>
        {switcher && <div className="flex flex-1 justify-center">{switcher}</div>}
        <button
          type="button"
          data-press="icon"
          aria-label="保存"
          disabled={!canSave || saving}
          onClick={onSave}
          className={`${round} text-[var(--aci)] disabled:cursor-default disabled:text-[#A9AFBA]`}
        >
          <SaveIcon size={22} />
        </button>
      </header>
      <div
        data-keyboard-scroll
        className="nxs-body nx-scroll -mx-[14px] flex min-h-0 flex-1 flex-col gap-[12px] overflow-y-auto overscroll-contain px-[14px] pt-[12px]"
        style={{ paddingBottom: "calc(24px + env(safe-area-inset-bottom))" }}
      >
        {sheetItems(children, ready)}
      </div>
    </>
  );
}

const KINDS: { kind: TodoKind; label: string }[] = [
  { kind: "todo", label: "待办" },
  { kind: "event", label: "日程" },
];

/** 顶栏的「待办｜日程」。blocked 是不能改成日程的原因，点了交给 onBlocked。 */
export function KindSwitch({ value, blocked, onChange, onBlocked }: {
  value: TodoKind;
  blocked: string | null;
  onChange(kind: TodoKind): void;
  onBlocked(reason: string): void;
}) {
  const name = useId();
  return (
    <GlideThumb
      activeKey={value}
      role="radiogroup"
      aria-label="待办还是日程"
      thumbClassName="bg-none! bg-white! shadow-[0_1px_3px_rgb(24_39_75/0.14),inset_0_1px_0_#fff]!"
      className="box-border grid h-[44px] grid-cols-[70px_70px] rounded-[22px] bg-[rgb(20_24_33/0.07)] p-[4px]"
    >
      {KINDS.map(({ kind, label }) => {
        const on = kind === value;
        const reason = kind === "event" && !on ? blocked : null;
        const tone = on ? "font-bold text-[var(--nx-ink)]" : `font-medium ${reason ? "text-[#A9AFBA]" : "text-[var(--nx-ink-2)]"}`;
        return (
          <label
            key={kind}
            data-thumb-key={kind}
            className={`relative flex h-[36px] items-center justify-center rounded-[18px] text-[16px] leading-none after:absolute after:inset-x-0 after:-inset-y-[4px] has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-[var(--aci)] ${reason ? "" : "cursor-pointer"} ${tone}`}
          >
            <input
              type="radio"
              name={name}
              checked={on}
              aria-disabled={reason ? true : undefined}
              onChange={() => (reason ? onBlocked(reason) : onChange(kind))}
              className="sr-only"
            />
            {label}
            {reason && <span className="sr-only">，{reason}</span>}
          </label>
        );
      })}
    </GlideThumb>
  );
}

const TABS: { kind: SheetKind; label: string }[] = [
  ...KINDS,
  { kind: "birthday", label: "生日" },
  { kind: "anniversary", label: "纪念日" },
  { kind: "countdown", label: "倒数日" },
];

/** blocked、onBlocked 同 KindSwitch。 */
export function TypeTabs({ value, blocked = null, onChange, onBlocked }: {
  value: SheetKind;
  blocked?: string | null;
  onChange(kind: SheetKind): void;
  onBlocked?(reason: string): void;
}) {
  return (
    <div role="tablist" aria-label="类型" className="flex flex-none gap-[6px]">
      {TABS.map(({ kind, label }) => {
        const active = kind === value;
        const reason = kind === "event" && !active ? blocked : null;
        return (
          <button
            key={kind}
            type="button"
            role="tab"
            aria-selected={active}
            aria-disabled={reason ? true : undefined}
            onClick={(event) => {
              if (active) return;
              if (reason) {
                onBlocked?.(reason);
                return;
              }
              event.currentTarget.closest<HTMLElement>('[role="dialog"]')?.focus({ preventScroll: true });
              onChange(kind);
            }}
            className={`h-[42px] min-w-0 flex-1 rounded-[21px] text-[15px] whitespace-nowrap ${
              active
                ? "bg-[color-mix(in_srgb,var(--ac)_62%,#4A5A66)] font-bold text-white shadow-[0_6px_14px_rgb(24_39_75/0.14)]"
                : `bg-white font-medium ${reason ? "text-[#A9AFBA]" : "text-[var(--nx-ink-2)]"}`
            }`}
          >
            {label}
            {reason && <span className="sr-only">，{reason}</span>}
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

/** 整行可点、右边写取值和箭头的行；展开时箭头朝下。popup 是弹出小抽屉的行，箭头不转。 */
export function ValueRow({
  label, value, open, tall, popup, filled, disabled, hideArrow, onClick,
}: {
  label: string;
  value: string;
  open: boolean;
  tall?: boolean;
  popup?: boolean;
  /** 已经设过的值写成墨色，「添加」「不重复」这样没设的是灰字 */
  filled?: boolean;
  /** 现在不能点，整行变灰 */
  disabled?: boolean;
  /** 箭头的位置让给别的按钮，仍占着地方，右边的字不挪 */
  hideArrow?: boolean;
  onClick(event: MouseEvent<HTMLButtonElement>): void;
}) {
  const turned = open && !popup;
  const tone = turned ? "font-semibold text-[var(--aci)]" : disabled ? "" : filled ? "text-[var(--nx-ink)]" : "text-[var(--nx-ink-2)]";
  return (
    <button
      type="button"
      data-press="row"
      aria-haspopup={popup ? "dialog" : undefined}
      aria-expanded={open}
      disabled={disabled}
      onClick={onClick}
      className={`box-border flex w-full flex-none items-center gap-[8px] pr-[14px] pl-[18px] text-left -outline-offset-2! disabled:cursor-default disabled:text-[#A9AFBA] ${tall ? "min-h-[56px]" : "min-h-[52px]"}`}
    >
      <span className="flex-1 text-[16px] leading-[1.3] font-semibold whitespace-nowrap">{label}</span>
      <span className={`nx-num min-w-0 truncate text-[15px] leading-[1.3] ${tone}`}>
        {value}
      </span>
      <ChevronTurn open={turned} style={{ rotate: turned ? "90deg" : undefined }} className={`-mr-[2px] ${disabled ? "text-[#C9CED6]" : "text-[var(--nx-ink-3)]"}`}>
        <span className={`flex transition-opacity duration-150 ${hideArrow ? "opacity-0" : ""}`}>
          <NextIcon size={18} />
        </span>
      </ChevronTurn>
    </button>
  );
}

/** 取值胶囊。placeholder 为真时是灰字占位；open 时变主题色浅底。 */
export function Pill({
  children, open, placeholder, label, disabled, onClick,
}: {
  children: ReactNode;
  open?: boolean;
  placeholder?: boolean;
  label?: string;
  /** 现在不能改 */
  disabled?: boolean;
  onClick(): void;
}) {
  const tone = disabled
    ? "bg-[#F1F3F6] text-[#A9AFBA] font-semibold disabled:cursor-default"
    : open
    ? "bg-[color-mix(in_srgb,var(--ac)_15%,#fff)] text-[var(--aci)] font-semibold"
    : placeholder
      ? "bg-[#F1F3F6] text-[#8A919D] font-medium"
      : "bg-[#EEF1F4] text-[var(--nx-ink)] font-semibold";
  return (
    <button
      type="button"
      aria-label={label}
      aria-expanded={open ?? false}
      disabled={disabled}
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
      data-press="icon"
      aria-label={label}
      onClick={onClick}
      className="-mr-[6px] flex h-[36px] w-[32px] flex-none items-center justify-center text-[var(--nx-ink-3)]"
    >
      <ClearIcon size={16} />
    </button>
  );
}

export function Switch({ label, checked, disabled, onChange }: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange(on: boolean): void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="relative mr-[2px] flex flex-none rounded-[15px] after:absolute after:-inset-[8px] disabled:cursor-default disabled:opacity-45"
    >
      <SwitchKnob on={checked} style={checked ? { backgroundColor: "color-mix(in srgb, var(--ac) 62%, #4A5A66)" } : undefined} />
    </button>
  );
}

/** 一行下面的小字说明。alert 是要改的问题。 */
export function RowNote({ alert, children }: { alert?: boolean; children: string }) {
  return (
    <p
      role={alert ? "alert" : "status"}
      className={`m-0 px-[18px] pb-[12px] text-right text-[13px] leading-[1.3] ${alert ? "text-[var(--nx-late)]" : "text-[var(--nx-ink-3)]"}`}
    >
      {children}
    </p>
  );
}

/** 有几项不能改时的原因，放在这几项上面。字多，靠左写。 */
export function LockNote({ children }: { children: string }) {
  return <p className="m-0 flex-none px-[18px] text-[13px] leading-[1.45] text-[var(--nx-ink-3)]">{children}</p>;
}

export function Reveal({ open, last, children }: {
  open: boolean;
  /** 下面不画分隔线 */
  last?: boolean;
  children: ReactNode;
}) {
  const ready = useContext(BodyReady);
  const box = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  useEffect(() => {
    const el = box.current;
    if (!ready || !open || !el) return;
    // 等展开完成再滚动，途中切到别的行就取消。
    let active = true;
    const moving = el.closest(".mo-collapse")?.getAnimations() ?? [];
    void Promise.allSettled(moving.map((animation) => animation.finished)).then(() => {
      if (active) el.scrollIntoView({ block: "nearest", behavior: reduced ? "instant" : "smooth" });
    });
    return () => { active = false; };
  }, [ready, open, reduced]);
  return (
    <Collapse open={open} className="flex-none">
      <div ref={box} className="scroll-my-[16px]">
        <Divider />
        {children}
        {!last && <Divider />}
      </div>
    </Collapse>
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
    if (!value) {
      el.style.height = "";
      return;
    }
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
