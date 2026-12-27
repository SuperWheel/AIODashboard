import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Presence, SwapView } from "../../motion";
import { Trash } from "./icons";

// 退场时表单还在，旧请求的结果不能再改动它。
export function useRequestTurn(open: boolean, session: number) {
  const turn = useRef(0);
  useLayoutEffect(() => () => { turn.current++; }, [open, session]);
  return turn;
}

// 控件消失或禁用前把焦点留在面板内，保证改过内容后仍能按 Esc。
export function focusSheet(control: HTMLElement | null) {
  control?.closest<HTMLElement>('[role="dialog"]')?.focus({ preventScroll: true });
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
      <Presence as="span" open appear key={bad ? "error" : "hint"}>{children}</Presence>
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
    <div className="mt-auto flex-none pt-[12px]">
      <SwapView
        swapKey={asking ? "confirm" : "start"}
        axis="y"
        direction={0}
        className="flex-col gap-[10px]"
        style={{ display: "flex" }}
      >
        {asking ? (
          <>
            <p role="alert" className="m-0 text-center text-[14px] leading-[1.45] text-[var(--nx-ink-2)]">
              {question}
            </p>
            <div className="flex gap-[10px]">
              <button
                ref={cancel}
                type="button"
                onClick={(event) => {
                  focusSheet(event.currentTarget);
                  setAsking(false);
                }}
                className="h-[52px] flex-1 rounded-[22px] bg-white text-[16px] font-semibold"
              >
                取消
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={(event) => {
                  focusSheet(event.currentTarget);
                  onConfirm();
                }}
                className={DANGER}
              >
                {confirm}
              </button>
            </div>
          </>
        ) : (
          <button type="button" data-press="row" onClick={() => setAsking(true)} className={`${DANGER} flex-none`}>
            <Trash />
            {label}
          </button>
        )}
      </SwapView>
    </div>
  );
}
