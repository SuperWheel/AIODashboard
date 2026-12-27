import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { Check, Close } from "../home/icons";

const FOCUSABLE = "button:not(:disabled), input:not(:disabled)";

/** 二级选择共用的居中小窗：点外面、按 Esc、点 × 都能关。 */
export function Dialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const panel = useRef<HTMLElement>(null);
  const pressedScrim = useRef(false);

  useLayoutEffect(() => {
    const previous = document.activeElement;
    const start = panel.current?.querySelector<HTMLElement>("[data-autofocus]") ?? panel.current;
    start?.focus({ preventScroll: true });
    return () => {
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "Tab" && panel.current) {
        const controls = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
        const first = controls[0];
        const last = controls[controls.length - 1];
        const at = document.activeElement;
        const outside = !panel.current.contains(at) || at === panel.current;
        if (e.shiftKey ? at === first || outside : at === last || outside) {
          e.preventDefault();
          (e.shiftKey ? last : first)?.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="nx-scrim absolute inset-0 z-40 flex items-center justify-center p-[22px] transition-opacity duration-150 starting:opacity-0"
      onPointerDown={(e) => {
        pressedScrim.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && pressedScrim.current) onClose();
        pressedScrim.current = false;
      }}
    >
      <section
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="nx-soft-glass flex max-h-full min-w-0 flex-1 flex-col overflow-y-auto rounded-[28px] p-[12px]"
        style={{ outline: "none" }}
      >
        <div className="flex flex-none items-center gap-[12px] pl-[10px]">
          <h2 className="m-0 min-w-0 flex-1 text-[17px] leading-[1.3] font-bold">{title}</h2>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="nx-btn-quiet flex size-[44px] flex-none items-center justify-center rounded-full"
          >
            <Close size={18} />
          </button>
        </div>
        {children}
      </section>
    </div>
  );
}

/** 单选列表，点一项就生效并关上。 */
export function ChoiceDialog<K extends string | number>({
  title,
  options,
  value,
  onChoose,
  onClose,
}: {
  title: string;
  options: { key: K; name: string }[];
  value: K;
  onChoose: (key: K) => void;
  onClose: () => void;
}) {
  return (
    <Dialog title={title} onClose={onClose}>
      <div role="group" aria-label={title} className="mt-[4px] flex flex-col">
        {options.map(({ key, name }) => {
          const active = key === value;
          return (
            <button
              key={key}
              type="button"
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
              {active && <Check size={18} strokeWidth={2.6} />}
            </button>
          );
        })}
      </div>
    </Dialog>
  );
}
