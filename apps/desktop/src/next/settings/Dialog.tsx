import type { ReactNode } from "react";
import { Check, Close } from "../home/icons";
import { Popup, Presence } from "../motion";
import { DANGER } from "../todo/danger";

export function Dialog({
  open,
  title,
  zIndex = 40,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  /** 盖在编辑面板上时要比它高 */
  zIndex?: number;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Popup
      open={open}
      variant="dialog"
      label={title}
      onClose={onClose}
      zIndex={zIndex}
      className="nx-soft-glass flex max-h-[calc(100%-44px)] w-[calc(100%-44px)] min-w-0 flex-col overflow-y-auto rounded-[28px] p-[12px]"
    >
      <div className="flex flex-none items-center gap-[12px] pl-[10px]">
        <h2 className="m-0 min-w-0 flex-1 text-[17px] leading-[1.3] font-bold">{title}</h2>
        <button
          type="button"
          data-press="icon"
          aria-label="关闭"
          onClick={onClose}
          className="nx-btn-quiet flex size-[44px] flex-none items-center justify-center rounded-full"
        >
          <Close size={18} />
        </button>
      </div>
      {children}
    </Popup>
  );
}

/** 动手前先说清楚会发生什么，两个按钮。 */
export function AskDialog({ open, title, confirm, cancel = "取消", danger, zIndex, onConfirm, onClose, children }: {
  open: boolean;
  title: string;
  confirm: string;
  cancel?: string;
  danger?: boolean;
  zIndex?: number;
  onConfirm: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog open={open} title={title} zIndex={zIndex} onClose={onClose}>
      <div className="mx-[10px] mt-[6px] mb-[16px] text-[15px] leading-[1.6] text-[var(--nx-ink-2)] [overflow-wrap:anywhere]">
        {children}
      </div>
      <DialogButtons confirm={confirm} cancel={cancel} danger={danger} onConfirm={onConfirm} onClose={onClose} />
    </Dialog>
  );
}

export function DialogButtons({ confirm, cancel = "取消", danger = false, disabled, onConfirm, onClose }: {
  confirm: string;
  cancel?: string;
  /** 做了找不回来的，确认按钮用红色 */
  danger?: boolean;
  disabled?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <div className="flex flex-none gap-[10px]">
      <button
        type="button"
        onClick={onClose}
        className="h-[48px] flex-1 rounded-[24px] bg-white text-[16px] font-semibold"
      >
        {cancel}
      </button>
      <button
        type="button"
        disabled={disabled}
        onClick={onConfirm}
        className={`${danger ? "" : "nx-btn-primary "}h-[48px] flex-1 rounded-[24px] text-[16px] font-semibold disabled:cursor-default disabled:opacity-45`}
        style={danger ? DANGER : undefined}
      >
        {confirm}
      </button>
    </div>
  );
}

/** 单选列表，点一项就生效并关上。 */
export function ChoiceDialog<K extends string | number>({
  open,
  title,
  options,
  value,
  onChoose,
  onClose,
}: {
  open: boolean;
  title: string;
  options: { key: K; name: string }[];
  value: K;
  onChoose: (key: K) => void;
  onClose: () => void;
}) {
  return (
    <Dialog open={open} title={title} onClose={onClose}>
      <div role="group" aria-label={title} className="mt-[4px] flex flex-col">
        {options.map(({ key, name }) => {
          const active = key === value;
          return (
            <button
              key={key}
              type="button"
              data-press="row"
              aria-pressed={active}
              onClick={() => {
                onChoose(key);
                onClose();
              }}
              className={`flex min-h-[52px] items-center gap-[12px] px-[10px] text-left text-[16px] leading-[1.3] ${
                active ? "font-bold text-[var(--aci)]" : ""
              }`}
            >
              <span className="flex-1">{name}</span>
              <Presence as="span" open={active} preset="scale">
                <Check size={18} strokeWidth={2.6} />
              </Presence>
            </button>
          );
        })}
      </div>
    </Dialog>
  );
}
