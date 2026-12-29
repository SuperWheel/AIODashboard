import { Popup } from "../motion";
import { splitService } from "./attachments";
import type { ConsentAsk } from "./state";

/** 第一次把图片或文件发给某个服务之前说明一次。不同意就不发。 */
export function ConsentDialog({ asking, onAccept, onDecline }: {
  asking: ConsentAsk | null;
  onAccept(): void;
  onDecline(): void;
}) {
  const { name, host } = splitService(asking?.service ?? "");
  return (
    <Popup
      open={asking !== null}
      onClose={onDecline}
      variant="dialog"
      role="alertdialog"
      label="把图片和文件发给助手"
      scrim="mo-sheet-scrim"
      zIndex={46}
      data-press-scope="on"
      className="as-root as-consent flex w-[calc(100%-44px)] min-w-0 flex-col rounded-[28px] px-[16px] pt-[22px] pb-[16px] outline-none"
    >
      {asking && (
        <>
          <h2 className="mx-[6px] mt-0 mb-[8px] text-[18px] leading-[1.35] font-bold [overflow-wrap:anywhere]">
            图片和文件会发给「{name}」
          </h2>
          <div className="mx-[6px] mb-[18px] flex flex-col gap-[8px] text-[15px] leading-[1.6] text-[#4A5262]">
            {host && <p className="m-0 truncate text-[13px] leading-[1.4] text-[#646B78]">{host}</p>}
            <p className="m-0">助手要看了内容才能回答。对方怎么保存和使用，AIOlist 管不到。</p>
            <p className="m-0">AIOlist 自己只把它们存在本机，不会同步；删掉这段会话时，会一起删掉。</p>
          </div>
          <div className="flex gap-[10px]">
            <button
              type="button"
              onClick={onDecline}
              className="h-[48px] flex-1 rounded-[24px] border border-[rgb(20_24_33/0.08)] bg-white text-[16px] font-semibold"
            >
              先不发
            </button>
            <button
              type="button"
              disabled={asking.busy}
              onClick={onAccept}
              className="as-btn-solid h-[48px] flex-1 rounded-[24px] text-[16px] font-semibold disabled:cursor-default disabled:opacity-45"
            >
              同意并发送
            </button>
          </div>
        </>
      )}
    </Popup>
  );
}
