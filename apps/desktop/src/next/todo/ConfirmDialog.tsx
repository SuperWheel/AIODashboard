import { Trash } from "../home/icons";
import { useModal } from "../home/useModal";
import { DANGER } from "./danger";

/** 删除前的确认窗：只有图标、一句话和两个按钮。放在整屏容器里，盖住底栏和编辑面板。 */
export default function ConfirmDialog({
  title,
  confirmLabel = "删除",
  onConfirm,
  onCancel,
}: {
  title: string;
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { panel, scrim } = useModal(onCancel);
  return (
    <div
      {...scrim}
      data-swipe-keep
      className="absolute inset-0 z-[46] flex items-center justify-center bg-[rgb(28_36_46/0.24)] p-[30px] backdrop-blur-[8px]"
    >
      <section
        ref={panel}
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="flex min-w-0 flex-1 flex-col gap-[16px] rounded-[28px] border border-white/95 px-[16px] pt-[24px] pb-[16px] backdrop-blur-[34px] backdrop-saturate-[1.8]"
        style={{
          outline: "none",
          background: "linear-gradient(168deg, rgb(255 255 255 / 0.94) 0%, rgb(255 255 255 / 0.8) 100%)",
          boxShadow:
            "0 24px 60px rgb(24 39 75 / 0.2), 0 2px 6px rgb(24 39 75 / 0.06), inset 0 1px 0 #fff",
        }}
      >
        <span
          className="flex size-[48px] items-center justify-center self-center rounded-full text-[#c2412d]"
          style={{ background: "color-mix(in srgb, #C2412D 11%, #fff)" }}
        >
          <Trash size={22} />
        </span>
        <h2 className="m-0 text-center text-[19px] leading-[1.3] font-bold">{title}</h2>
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
            onClick={onConfirm}
            className="h-[48px] flex-1 rounded-[24px] text-[16px] font-semibold"
            style={DANGER}
          >
            {confirmLabel}
          </button>
        </div>
      </section>
    </div>
  );
}
