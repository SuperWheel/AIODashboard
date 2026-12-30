import { useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { PinHeader, PinPart } from "../motion";
import { PIN_BLEED, ROUND_SCALE, ROW_LIFT } from "../shell/PinTitle";
import { Back } from "./model/icons";

export const NOTE = "m-0 text-[13px] leading-[1.45] text-[var(--nx-ink-3)]";
export const TEXT_BUTTON =
  "min-h-[44px] self-start px-[10px] text-left text-[14px] font-semibold text-[var(--aci)]";

/** 设置的子页：盖住底部导航栏，自己带背景，往上滚时标题收到中间。 */
export default function SubPage({ title, hint, head, corner, back = "返回设置", scrollRef, onBack, layers, children }: {
  title: string;
  /** 代替大标题的一块，收起后仍是 title */
  head?: ReactNode;
  /** 右上角的按钮，46px */
  corner?: ReactNode;
  /** 返回按钮的名字 */
  back?: string;
  /** 标题上面的一行小字 */
  hint?: ReactNode;
  scrollRef?: RefObject<HTMLDivElement>;
  onBack: () => void;
  /** 面板和弹窗，不跟着页面滚 */
  layers?: ReactNode;
  children: ReactNode;
}) {
  const page = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => page.current?.focus({ preventScroll: true }), []);
  return (
    <div
      ref={page}
      role="region"
      aria-label={title}
      tabIndex={-1}
      className="nx absolute inset-0 overflow-hidden"
      style={{ outline: "none" }}
    >
      <div
        ref={scrollRef}
        data-keyboard-scroll
        className="nx-scroll absolute inset-0 box-border flex flex-col gap-[18px] overflow-y-auto overscroll-contain scroll-pt-[calc(var(--nx-top)+48px)] px-[22px] pb-[calc(28px+env(safe-area-inset-bottom))]"
      >
        {hint && (
          <p className="pointer-events-none absolute inset-x-0 top-[calc(var(--nx-top)-24px)] m-0 text-center text-[12px] leading-none text-[var(--nx-ink-3)]">
            {hint}
          </p>
        )}
        <PinHeader className={`${PIN_BLEED} items-start ${head ? "gap-[18px]" : "gap-[14px]"}`}>
          <PinPart to={{ y: ROW_LIFT, scale: ROUND_SCALE }}>
            <button
              type="button"
              data-press="icon"
              aria-label={back}
              onClick={onBack}
              className="nx-glass flex size-[46px] items-center justify-center rounded-full"
            >
              <Back />
            </button>
          </PinPart>
          {corner && (
            <PinPart
              to={{ y: ROW_LIFT, scale: ROUND_SCALE }}
              origin="right center"
              className="absolute top-[var(--nx-top)] right-[22px]"
            >
              {corner}
            </PinPart>
          )}
          <PinPart swap="out" range={[0, 0.5]} to={{ y: -32, opacity: 0 }} className={head ? "w-full" : ""}>
            {head ?? <h1 className="m-0 text-[32px] leading-[1.1] font-bold tracking-[-0.3px]">{title}</h1>}
          </PinPart>
          <PinPart
            swap="in"
            range={[0.5, 1]}
            from={{ y: 8, opacity: 0 }}
            className="absolute inset-x-[82px] top-[calc(var(--nx-top)-4px)] flex h-[40px] items-center justify-center text-[17px] font-bold"
            style={{ pointerEvents: "none" }}
          >
            {title}
          </PinPart>
        </PinHeader>
        {children}
      </div>
      {layers}
    </div>
  );
}
