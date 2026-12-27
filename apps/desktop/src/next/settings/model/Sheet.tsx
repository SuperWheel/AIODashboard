import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Check, Close } from "../../home/icons";
import { Trash } from "./icons";

const FOCUSABLE = "button:not(:disabled), input:not(:disabled)";
const ROUND = "flex size-[44px] flex-none items-center justify-center rounded-full bg-white";

/**
 * 从底部升起的面板。属性和新建面板那边的 `sheet/ui.tsx` 的 Sheet 一致，
 * 两边合到一起后可以直接换成那一个。
 */
export function Sheet({
  title,
  canSave,
  saving,
  onSave,
  onClose,
  children,
}: {
  title: string;
  canSave: boolean;
  saving: boolean;
  onSave: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const panel = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const previous = document.activeElement;
    panel.current?.focus({ preventScroll: true });
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) {
        previous.focus({ preventScroll: true });
      }
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || !panel.current) return;
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "Tab") {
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
    <div className="absolute inset-0 z-[45] overflow-hidden">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-[rgb(28_36_46/0.26)] backdrop-blur-[8px] transition-opacity duration-200 starting:opacity-0"
      />
      <section
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="absolute inset-x-0 bottom-0 box-border flex flex-col overflow-hidden rounded-t-[32px] border border-b-0 border-white/90 px-[14px] pt-[8px] backdrop-blur-[34px] backdrop-saturate-[1.4] transition-transform duration-300 ease-out motion-reduce:transition-none starting:translate-y-full"
        style={{
          top: "max(54px, calc(env(safe-area-inset-top) + 10px))",
          outline: "none",
          background:
            "linear-gradient(180deg, rgb(241 244 246 / 0.95) 0%, rgb(235 239 242 / 0.96) 100%)",
          boxShadow: "0 -20px 56px rgb(16 24 40 / 0.22), inset 0 1px 0 #fff",
        }}
      >
        <div aria-hidden="true" className="flex h-[8px] flex-none justify-center">
          <span className="h-[5px] w-[36px] rounded-[3px] bg-[rgb(20_24_33/0.18)]" />
        </div>
        <header className="mt-[12px] flex flex-none items-center gap-[10px]">
          <button type="button" aria-label="取消" onClick={onClose} className={ROUND}>
            <Close size={20} strokeWidth={2.2} />
          </button>
          <h2 className="m-0 min-w-0 flex-1 truncate text-center text-[18px] leading-[1.2] font-bold">
            {title}
          </h2>
          <button
            type="button"
            aria-label="保存"
            disabled={!canSave || saving}
            onClick={onSave}
            className={`${ROUND} text-[var(--aci)] disabled:cursor-default disabled:text-[#a9afba]`}
          >
            <Check size={22} strokeWidth={2.8} />
          </button>
        </header>
        <div className="nx-scroll -mx-[14px] flex min-h-0 flex-1 flex-col gap-[12px] overflow-y-auto overscroll-contain px-[14px] pt-[12px] pb-[calc(22px+env(safe-area-inset-bottom))]">
          {children}
        </div>
      </section>
    </div>
  );
}

export function FieldCard({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-none flex-col overflow-hidden rounded-[22px] bg-white">{children}</div>
  );
}

export const FieldLine = () => (
  <div aria-hidden="true" className="mx-[18px] h-px flex-none bg-[rgb(20_24_33/0.08)]" />
);

/** 上面小标签、下面输入，右边可以放一个小按钮。 */
export function Field({
  label,
  action,
  children,
}: {
  label: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="box-border flex min-h-[66px] items-center gap-[8px] rounded-[22px] py-[9px] pr-[14px] pl-[18px] has-[input:focus]:shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--ac)_45%,#fff)]">
      <label className="flex min-w-0 flex-1 flex-col gap-[4px]">
        <span className="text-[13px] leading-[1.2] font-semibold text-[var(--nx-ink-3)]">
          {label}
        </span>
        {children}
      </label>
      {action}
    </div>
  );
}

export const INPUT =
  "nx-num h-[22px] w-full min-w-0 bg-transparent p-0 text-[16px] leading-[1.35] outline-none! placeholder:text-[#757c89] placeholder:opacity-100";

export function SmallButton({
  disabled,
  onClick,
  children,
}: {
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="relative h-[36px] flex-none rounded-[18px] bg-[#eef1f4] px-[13px] text-[15px] leading-none font-semibold after:absolute after:-inset-[4px] disabled:cursor-default disabled:text-[var(--nx-ink-3)]"
    >
      {children}
    </button>
  );
}

/** 卡片下面的说明；bad 时换成出错的颜色。 */
export function Hint({ bad = false, children }: { bad?: boolean; children: ReactNode }) {
  return (
    <p
      aria-live="polite"
      className={`mx-[18px] -mt-[4px] mb-0 flex-none text-[13px] leading-[1.45] ${bad ? "text-[var(--nx-late)]" : "text-[var(--nx-ink-3)]"}`}
    >
      {children}
    </p>
  );
}

const DANGER =
  "flex h-[52px] flex-1 items-center justify-center gap-[8px] rounded-[22px] border border-transparent bg-[#c64f3f] text-[16px] leading-none font-semibold text-white shadow-[0_6px_14px_rgb(24_39_75/0.12),inset_0_1px_0_rgb(255_255_255/0.3)] disabled:opacity-60";

/** 贴着面板底边的红色按钮。点第一下只是问一句，再点一次才执行。 */
export function DangerZone({
  label,
  question,
  confirm,
  busy,
  onConfirm,
}: {
  label: string;
  question: string;
  confirm: string;
  busy: boolean;
  onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (asking) cancel.current?.focus();
  }, [asking]);

  return (
    <div className="mt-auto flex flex-none flex-col gap-[10px] pt-[12px]">
      {asking ? (
        <>
          <p role="alert" className="m-0 text-center text-[14px] leading-[1.45] text-[var(--nx-ink-2)]">
            {question}
          </p>
          <div className="flex gap-[10px]">
            <button
              ref={cancel}
              type="button"
              onClick={() => setAsking(false)}
              className="h-[52px] flex-1 rounded-[22px] bg-white text-[16px] font-semibold"
            >
              取消
            </button>
            <button type="button" disabled={busy} onClick={onConfirm} className={DANGER}>
              {confirm}
            </button>
          </div>
        </>
      ) : (
        <button type="button" onClick={() => setAsking(true)} className={`${DANGER} flex-none`}>
          <Trash />
          {label}
        </button>
      )}
    </div>
  );
}
