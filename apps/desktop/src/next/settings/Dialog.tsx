import type { ReactNode } from "react";
import { Check, Close } from "../home/icons";
import { Popup, Presence } from "../motion";

export function Dialog({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Popup
      open={open}
      variant="dialog"
      label={title}
      onClose={onClose}
      zIndex={40}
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
