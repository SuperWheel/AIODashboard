import type { ReactNode } from "react";
import { TrashIcon } from "../home/icons";
import { Popup } from "../motion";
import { DANGER } from "./danger";

/** 删除前的确认窗：图标、一句话和两个按钮，删了会牵连别处时在 children 里写明。放在整屏容器里，盖住底栏和编辑面板。 */
export default function ConfirmDialog({
  open,
  title,
  busy,
  children,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  /** 正在删，按钮先不能再点 */
  busy?: boolean;
  children?: ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Popup
      open={open}
      onClose={onCancel}
      variant="dialog"
      role="alertdialog"
      label={title}
      zIndex={46}
      scrim="mo-sheet-scrim"
      className="nx-soft-glass flex w-[calc(100%-60px)] min-w-0 flex-col gap-[16px] rounded-[28px] px-[16px] pt-[24px] pb-[16px]"
      style={{
        background: "linear-gradient(168deg, rgb(255 255 255 / 0.94) 0%, rgb(255 255 255 / 0.8) 100%)",
        boxShadow:
          "0 24px 60px rgb(24 39 75 / 0.2), 0 2px 6px rgb(24 39 75 / 0.06), inset 0 1px 0 #fff",
      }}
    >
      <span
        className="flex size-[48px] items-center justify-center self-center rounded-full text-[#c2412d]"
        style={{ background: "color-mix(in srgb, #C2412D 11%, #fff)" }}
      >
        <TrashIcon size={22} />
      </span>
      <h2 className="m-0 text-center text-[19px] leading-[1.3] font-bold">{title}</h2>
      {children && (
        <div className="-mt-[6px] text-[14px] leading-[1.55] text-[var(--nx-ink-2)] [overflow-wrap:anywhere]">{children}</div>
      )}
      <div className="flex gap-[10px] pt-[2px]">
        <button
          type="button"
          onClick={onCancel}
          className="h-[48px] flex-1 rounded-[24px] border border-[rgb(20_24_33/0.08)] bg-white text-[16px] font-semibold text-[#2e3542]"
          style={{ boxShadow: "0 4px 12px rgb(24 39 75 / 0.07), 0 1px 2px rgb(24 39 75 / 0.04)" }}
        >
          取消
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onConfirm}
          className="h-[48px] flex-1 rounded-[24px] text-[16px] font-semibold disabled:cursor-default disabled:opacity-55"
          style={DANGER}
        >
          删除
        </button>
      </div>
    </Popup>
  );
}
