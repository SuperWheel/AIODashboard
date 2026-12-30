import type { ReactNode } from "react";
import { Popup } from "../../motion";
import { moveInMenu } from "../../shell/menu";
import type { HubController } from "./controller";
import type { HubEntry } from "./types";

const icon = (weight: number, children: ReactNode) => (
  <svg
    aria-hidden="true" className="flex-none" width="21" height="21" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth={weight} strokeLinecap="round" strokeLinejoin="round"
  >
    {children}
  </svg>
);
const PAUSE = icon(2.4, <path d="M9 6.500v11M15 6.500v11" />);
const AGAIN = icon(2, <><path d="M19.500 12a7.500 7.500 0 1 1-2.400-5.500" /><path d="M19.800 4.200v3.600h-3.600" /></>);
const CLEAR = icon(2, (
  <>
    <path d="M4 6.500h16" />
    <path d="M9.500 6.500V5a1.500 1.500 0 0 1 1.500-1.500h2a1.500 1.500 0 0 1 1.500 1.500v1.500" />
    <path d="M6 6.500l.800 11.600a2.500 2.500 0 0 0 2.500 2.400h5.400a2.500 2.500 0 0 0 2.500-2.400L18 6.500" />
    <path d="M10 11v5.500M14 11v5.500" />
  </>
));

/** 详情右上角的菜单。停用着的没有「停用」。 */
export function DetailMenu({ entry, hub, busy, anchor, onClose }: {
  entry: HubEntry;
  hub: HubController;
  busy: boolean;
  anchor: HTMLElement | null;
  onClose: () => void;
}) {
  const items = [
    ...(entry.phase === "connected" ? [{ label: "停用", icon: PAUSE, run: hub.askStop }] : []),
    { label: "重新连接", icon: AGAIN, run: hub.reconnect },
    { label: "断开并清除", icon: CLEAR, run: hub.askClear, danger: true },
  ];
  return (
    <Popup
      open={!!anchor} anchor={anchor} onClose={onClose} onKeyDown={moveInMenu}
      variant="menu" label={entry.name} zIndex={40} scrim="bg-[rgb(28_36_46/0.1)]"
      className="box-border w-[206px] rounded-[22px] border border-white/95 px-[6px] py-[4px] shadow-[0_16px_40px_rgb(24_39_75/0.16),0_2px_6px_rgb(24_39_75/0.06),inset_0_1px_0_#fff] backdrop-blur-[24px] backdrop-saturate-[1.6]"
      style={{ background: "linear-gradient(168deg, rgb(255 255 255 / 0.94) 0%, rgb(255 255 255 / 0.76) 100%)" }}
    >
      {items.map(({ label, icon, run, danger }, i) => (
        <div key={label} role="none">
          {i > 0 && <div aria-hidden="true" className="mx-[12px] h-px bg-[rgb(20_24_33/0.07)]" />}
          <button
            type="button" role="menuitem" data-press="row" disabled={busy}
            onClick={() => {
              onClose();
              void run(entry.id);
            }}
            className={`box-border flex h-[50px] w-full items-center gap-[12px] px-[14px] text-left text-[16px] leading-none disabled:cursor-default disabled:opacity-45 ${danger ? "text-[#c64f3f]" : ""}`}
          >
            {icon}
            {label}
          </button>
        </div>
      ))}
    </Popup>
  );
}
