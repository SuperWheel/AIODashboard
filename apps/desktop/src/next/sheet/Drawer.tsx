import { createContext, Fragment, useContext, useId, useState, type ReactNode } from "react";
import { BottomSheet, ChevronTurn, GlideThumb } from "../motion";
import "./sheet.css";
import { ClearIcon, CloseIcon, MinusIcon, MoreIcon, NextIcon, SaveIcon } from "./icons";

/**
 * 面板里再弹一层的小抽屉，和抽屉里用的小控件。
 * 选项先留在抽屉里：点「确定」才写回；点「取消」、点背景、下拉、Esc、返回键都丢弃。
 */

const ROUND = "flex size-[44px] flex-none items-center justify-center rounded-full bg-white shadow-[0_1px_2px_rgb(24_39_75/0.05)]";
const Shell = createContext({ titleId: "", title: "", onClose() {} });

/**
 * 抽屉外壳，挂在和面板同级的弹层容器里。暂存的选项写成 children 里一个组件的 state，每次打开都会重新开始：
 * <Drawer open={open} title="提醒" onClose={close}><RemindForm … /></Drawer>
 */
export function Drawer({ open, title, onClose, children }: {
  open: boolean;
  title: string;
  onClose(): void;
  children: ReactNode;
}) {
  const titleId = useId();
  // 退场途中又打开时，上一次没确定的选项也要丢掉
  const [round, setRound] = useState({ open, count: 0 });
  if (round.open !== open) setRound({ open, count: round.count + (open ? 1 : 0) });
  return (
    <BottomSheet
      mist
      open={open}
      onClose={onClose}
      label={title}
      aria-labelledby={titleId}
      zIndex={46}
      className="nxs-drawer box-border flex flex-col gap-[12px] px-[14px] pt-[8px] text-[var(--nx-ink)]"
    >
      <Shell.Provider value={{ titleId, title, onClose }}>
        <Fragment key={round.count}>{children}</Fragment>
      </Shell.Provider>
    </BottomSheet>
  );
}

/** 标题栏、内容和最下面一句说明。放在 Drawer 里，由持有暂存选项的组件来画。 */
export function DrawerContent({ note, warn, onConfirm, children }: {
  note?: string;
  /** 说明是一处要改的问题 */
  warn?: boolean;
  /** 写回选项；抽屉由这里关上 */
  onConfirm(): void;
  children: ReactNode;
}) {
  const { titleId, title, onClose } = useContext(Shell);
  return (
    <>
      <div aria-hidden="true" className="flex h-[8px] flex-none touch-pan-x justify-center">
        <span className="h-[5px] w-[36px] rounded-[3px] bg-[rgb(20_24_33/0.18)]" />
      </div>
      <header className="flex flex-none touch-pan-x items-center gap-[10px]">
        <button type="button" data-press="icon" aria-label="取消" onClick={onClose} className={ROUND}>
          <CloseIcon size={20} />
        </button>
        <h2 id={titleId} className="m-0 flex-1 text-center text-[17px] leading-[1.2] font-bold">{title}</h2>
        <button
          type="button"
          data-press="icon"
          aria-label="确定"
          onClick={() => {
            onConfirm();
            onClose();
          }}
          className={`${ROUND} text-[var(--aci)]`}
        >
          <SaveIcon size={20} />
        </button>
      </header>
      <div className="nx-scroll -mx-[14px] flex min-h-0 flex-col gap-[10px] overflow-y-auto overscroll-contain px-[14px]">
        {children}
        {note && (
          <p role="status" className={`nx-num m-0 flex-none px-[18px] text-[13px] leading-[1.45] ${warn ? "text-[var(--nx-late)]" : "text-[var(--nx-ink-3)]"}`}>
            {note}
          </p>
        )}
      </div>
    </>
  );
}

/** 只看或另有按钮的抽屉：右上没有勾，按钮放在 footer 里，内容再长也一直看得到。 */
export function DrawerPanel({ footer, children }: { footer?: ReactNode; children: ReactNode }) {
  const { titleId, title, onClose } = useContext(Shell);
  return (
    <>
      <div aria-hidden="true" className="flex h-[8px] flex-none touch-pan-x justify-center">
        <span className="h-[5px] w-[36px] rounded-[3px] bg-[rgb(20_24_33/0.18)]" />
      </div>
      <header className="flex flex-none touch-pan-x items-center gap-[10px]">
        <button type="button" data-press="icon" aria-label="关闭" onClick={onClose} className={ROUND}>
          <CloseIcon size={20} />
        </button>
        <h2 id={titleId} className="m-0 flex-1 text-center text-[17px] leading-[1.2] font-bold">{title}</h2>
        <span aria-hidden="true" className="w-[44px] flex-none" />
      </header>
      <div className="nx-scroll -mx-[14px] flex min-h-0 flex-col gap-[10px] overflow-y-auto overscroll-contain px-[14px]">
        {children}
      </div>
      {footer && <div className="flex-none pt-[2px]">{footer}</div>}
    </>
  );
}

/** 卡片里的小标题，右边可以带一句灰字；给了 action 就换成文字按钮。 */
export function DrawerLabel({ children, hint, action }: {
  children: ReactNode;
  hint?: string;
  action?: { text: string; onClick(): void };
}) {
  return (
    <div className="flex min-h-[48px] flex-none items-center gap-[8px] px-[18px]">
      <span className="flex-1 text-[16px] leading-[1.3] font-semibold">{children}</span>
      {action ? (
        <button
          type="button"
          onClick={(event) => {
            // 点完按钮可能就没了，焦点留在抽屉里
            event.currentTarget.closest<HTMLElement>('[role="dialog"]')?.focus({ preventScroll: true });
            action.onClick();
          }}
          className="-mr-[10px] min-h-[44px] flex-none px-[10px] text-[14px] font-semibold text-[var(--aci)]"
        >
          {action.text}
        </button>
      ) : hint && <span className="flex-none text-[13px] leading-none text-[#8A919D]">{hint}</span>}
    </div>
  );
}

const FOCUS =
  "has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-[var(--aci)]";
// 看起来 36，点击区补到 44
const HIT = "relative after:absolute after:-inset-[4px]";
const CHIP_ON =
  "bg-[color-mix(in_srgb,var(--ac)_11%,#fff)] font-bold text-[var(--aci)] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ac)_30%,#fff),inset_0_1px_0_rgb(255_255_255/0.9)]";
const CHIP_OFF = "bg-[#EEF1F4] font-medium text-[#2E3542]";
const CHIP_DISABLED = "bg-[#F1F3F6] font-medium text-[#A9AFBA]";

export interface ChipOption<T> {
  value: T;
  text: string;
  /** 自己加的选项：带一个叉，点了就取消选中 */
  removable?: boolean;
  /** 现在不能选 */
  disabled?: boolean;
}

export type ChipGridProps<T> = {
  label: string;
  columns: number;
  options: readonly ChipOption<T>[];
} & (
  | { multiple?: false; /** null 是一个都没选 */ value: T | null; onChange(value: T): void }
  | { multiple: true; value: readonly T[]; /** picked 是刚点的那一个 */ onChange(value: T[], picked: T): void }
);

/** 等宽的胶囊网格。单选是一组 radio；multiple 是一组 checkbox，按 options 的顺序交回选中的几个。 */
export function ChipGrid<T extends string | number>(props: ChipGridProps<T>) {
  const { label, columns, options } = props;
  const name = useId();
  const isOn = (value: T) => (props.multiple ? props.value.includes(value) : props.value === value);
  const pick = (value: T) => {
    if (props.multiple)
      props.onChange(options.map((o) => o.value).filter((v) => (v === value ? !isOn(v) : isOn(v))), value);
    else props.onChange(value);
  };
  return (
    <div
      role={props.multiple ? "group" : "radiogroup"}
      aria-label={label}
      className="grid flex-none gap-[8px] px-[16px] pb-[14px]"
      style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
    >
      {options.map(({ value, text, removable, disabled }) => {
        const on = isOn(value);
        return (
          <label
            key={value}
            data-press={disabled ? "none" : "button"}
            className={`nx-num flex h-[36px] min-w-0 items-center justify-center rounded-[18px] px-[4px] text-[14px] leading-none whitespace-nowrap ${HIT} ${FOCUS} ${on ? CHIP_ON : disabled ? CHIP_DISABLED : CHIP_OFF} ${disabled ? "" : "cursor-pointer"}`}
          >
            <input
              type={props.multiple ? "checkbox" : "radio"}
              name={name}
              checked={on}
              disabled={disabled}
              onChange={() => pick(value)}
              className="sr-only"
            />
            {text}
            {removable && (
              <span aria-hidden="true" className="-mr-[4px] ml-[3px] flex opacity-70">
                <ClearIcon size={12} />
              </span>
            )}
          </label>
        );
      })}
    </div>
  );
}

/** 「自定义」这样的一行：点了在下面展开。active 表示正在用它里面的设置。 */
export function ExpandRow({ label, value, open, active = open, onClick }: {
  label: string;
  value: string;
  open: boolean;
  active?: boolean;
  onClick(): void;
}) {
  return (
    <button
      type="button"
      data-press="row"
      aria-expanded={open}
      onClick={onClick}
      className="box-border flex min-h-[52px] w-full flex-none items-center gap-[8px] pr-[14px] pl-[18px] text-left -outline-offset-2!"
    >
      <span className={`flex-1 text-[16px] leading-[1.3] whitespace-nowrap ${active ? "font-bold text-[var(--aci)]" : "font-semibold"}`}>
        {label}
      </span>
      <span className={`min-w-0 truncate text-[14px] leading-[1.3] ${active ? "nx-num font-semibold text-[var(--aci)]" : "text-[#8A919D]"}`}>
        {value}
      </span>
      <ChevronTurn open={open} className="-mr-[2px] text-[var(--nx-ink-3)]">
        <span className="flex rotate-90">
          <NextIcon size={18} />
        </span>
      </ChevronTurn>
    </button>
  );
}

export function Stepper({ label, value, min, max, onStep }: {
  label: string;
  value: number;
  min: number;
  max: number;
  onStep(by: 1 | -1): void;
}) {
  const button = `flex size-[36px] flex-none items-center justify-center rounded-full text-[#2E3542] disabled:cursor-default disabled:text-[#A9AFBA] ${HIT}`;
  return (
    <div role="group" aria-label={label} className="flex h-[36px] flex-none items-center rounded-[18px] bg-[#EEF1F4]">
      <button type="button" data-press="icon" aria-label={`${label}减一`} disabled={value <= min} onClick={() => onStep(-1)} className={button}>
        <MinusIcon size={16} />
      </button>
      <span className="nx-num min-w-[22px] text-center text-[16px] leading-none font-bold">{value}</span>
      <button type="button" data-press="icon" aria-label={`${label}加一`} disabled={value >= max} onClick={() => onStep(1)} className={button}>
        <MoreIcon size={16} />
      </button>
    </div>
  );
}

export function Segments<T extends string>({ label, options, value, onChange }: {
  label: string;
  options: readonly { value: T; text: string }[];
  value: T | null;
  onChange(value: T): void;
}) {
  const name = useId();
  return (
    <GlideThumb
      activeKey={value ?? ""}
      role="radiogroup"
      aria-label={label}
      thumbClassName="bg-none! bg-white! shadow-[0_1px_3px_rgb(24_39_75/0.14),inset_0_1px_0_#fff]!"
      className="box-border grid h-[36px] min-w-0 flex-1 rounded-[18px] bg-[#EEF1F4] p-[3px]"
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {options.map(({ value: key, text }) => {
        const on = key === value;
        return (
          <label
            key={key}
            data-thumb-key={key}
            className={`relative flex h-[30px] cursor-pointer items-center justify-center rounded-[15px] text-[14px] leading-none after:absolute after:inset-x-0 after:-inset-y-[7px] ${on ? "font-bold text-[var(--nx-ink)]" : "font-medium text-[var(--nx-ink-2)]"} ${FOCUS}`}
          >
            <input type="radio" name={name} checked={on} onChange={() => onChange(key)} className="sr-only" />
            {text}
          </label>
        );
      })}
    </GlideThumb>
  );
}

/** 主题色的圆形加号。 */
export function AddButton({ label, disabled, onClick }: { label: string; disabled?: boolean; onClick(): void }) {
  return (
    <button
      type="button"
      data-press="icon"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={`flex size-[36px] flex-none items-center justify-center rounded-full ${HIT} ${
        disabled
          ? "cursor-default bg-[#EEF1F4] text-[#A9AFBA]"
          : "bg-[var(--ac)] text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.35),0_3px_8px_color-mix(in_srgb,var(--ac)_30%,transparent)]"
      }`}
    >
      <MoreIcon size={18} />
    </button>
  );
}

/** 周几圆钮。locked：选中但现在不能取消。 */
export function RoundToggle({ label, on, locked, onClick, children }: {
  label: string;
  on: boolean;
  locked?: boolean;
  onClick(): void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      data-press="icon"
      aria-label={label}
      aria-pressed={on}
      aria-disabled={locked || undefined}
      onClick={onClick}
      className={`size-[36px] flex-none rounded-full text-[14px] leading-none ${HIT} ${on ? CHIP_ON : CHIP_OFF}`}
    >
      {children}
    </button>
  );
}
