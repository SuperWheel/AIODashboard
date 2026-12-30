import { Close } from "../../home/icons";
import { BottomSheet } from "../../motion";
import { NOTE } from "../../settings/SubPage";
import "../../sheet/sheet.css";
import { AppIcon } from "./AppIcon";
import { entryOf, type GrantStep, type HubController, type HubView } from "./controller";
import { gapsOf } from "./grants";
import type { Grant, HubEntry } from "./types";
import { GrantIcon, GrantMark, Num, PRIMARY } from "./ui";

/** 连接前的抽屉：列出会申请哪几项，一个按钮办完。没开全时留在这里说还差几项。 */
export function GrantSheet({ hub, view }: { hub: HubController; view: HubView }) {
  const { sheet } = view;
  const entry = entryOf(view, sheet?.id);
  return (
    <BottomSheet
      mist
      open={!!sheet && !!entry}
      onClose={hub.closeSheet}
      label={`连接${entry?.name ?? ""}`}
      zIndex={46}
      className="nxs-drawer box-border flex flex-col gap-[14px] px-[14px] pt-[8px] text-[var(--nx-ink)]"
    >
      {sheet && entry && <Body hub={hub} sheet={sheet} entry={entry} busy={view.busy} />}
    </BottomSheet>
  );
}

function Body({ hub, sheet, entry, busy }: {
  hub: HubController;
  sheet: GrantStep;
  entry: HubEntry;
  busy: boolean;
}) {
  const { id, name, summary, glyph, grants } = entry;
  const gaps = gapsOf(entry);
  const short = sheet.stage === "gap" && gaps.length > 0;
  // 申请前只列会问到的；都已经有了就全列出来，打着勾
  const shown = short || gaps.length === 0 ? grants : gaps;
  return (
    <>
      <div aria-hidden="true" className="flex h-[8px] flex-none touch-pan-x justify-center">
        <span className="h-[5px] w-[36px] rounded-[3px] bg-[rgb(20_24_33/0.18)]" />
      </div>
      <header className="flex flex-none touch-pan-x items-center gap-[14px] px-[4px] pt-[4px]">
        <AppIcon id={id} glyph={glyph} size={56} />
        <div className="flex min-w-0 flex-1 flex-col gap-[5px]">
          <h2 className="m-0 text-[20px] leading-[1.2] font-bold">连接{name}</h2>
          <span className="text-[14px] leading-[1.35] text-[var(--nx-ink-3)]">{summary}</span>
        </div>
        <button
          type="button" data-press="icon" aria-label="取消" onClick={hub.closeSheet}
          className="flex size-[44px] flex-none items-center justify-center self-start rounded-full bg-white shadow-[0_1px_2px_rgb(24_39_75/0.05)]"
        >
          <Close size={20} strokeWidth={2.2} />
        </button>
      </header>
      <div className="nx-scroll -mx-[14px] flex min-h-0 flex-col gap-[14px] overflow-y-auto overscroll-contain px-[14px]">
        {shown.length > 0 && (
          <div className="flex flex-none flex-col rounded-[22px] bg-white">
            <h3
              aria-live="polite"
              className="m-0 box-border flex min-h-[44px] items-center px-[16px] pt-[4px] text-[14px] leading-[1.3] font-semibold text-[var(--nx-ink-3)]"
            >
              <span>
                {short ? <>还差 <Num>{gaps.length}</Num> 项</>
                  : gaps.length > 0 ? <>会向你申请这 <Num>{gaps.length}</Num> 项</> : "需要的授权都开着"}
              </span>
            </h3>
            <ul className="m-0 list-none p-0">
              {shown.map((grant) => (
                <GrantItem key={grant.id} grant={grant} marked={short || gaps.length === 0} />
              ))}
            </ul>
          </div>
        )}
        {grants.some((grant) => grant.id === "write") && (
          <p className={`${NOTE} -mt-[2px] flex-none px-[16px]`}>
            连接后先只读进来。第一次往{name}里写之前，会先给你一张清单确认。
          </p>
        )}
      </div>
      <div className="mt-[2px] flex flex-none flex-col gap-[10px]">
        <button
          type="button" disabled={busy} onClick={() => void hub.grant()}
          className={`${PRIMARY} h-[54px] rounded-[27px] text-[17px] shadow-[0_6px_14px_rgb(24_39_75/0.12),inset_0_1px_0_rgb(255_255_255/0.3)]`}
        >
          {short ? "去开启" : "连接并开启"}
        </button>
        {short && !gaps.some(({ required }) => required) && (
          <button
            type="button" disabled={busy} onClick={() => void hub.connectPartly()}
            className="h-[48px] flex-none rounded-[24px] bg-white text-[16px] font-semibold disabled:cursor-default disabled:opacity-55"
          >
            先只读连接
          </button>
        )}
      </div>
    </>
  );
}

function GrantItem({ grant, marked }: { grant: Grant; marked: boolean }) {
  const on = grant.access === "granted";
  return (
    <li className="relative box-border flex min-h-[58px] items-center gap-[12px] px-[16px] py-[8px] not-last:mb-px not-last:after:absolute not-last:after:inset-x-[16px] not-last:after:top-full not-last:after:h-px not-last:after:bg-[rgb(20_24_33/0.08)]">
      {marked ? <GrantMark on={on} /> : <GrantIcon name={grant.icon} />}
      <div className="flex min-w-0 flex-1 flex-col gap-[3px]">
        <span className="text-[16px] leading-[1.3] font-semibold">{grant.name}</span>
        <span className="text-[13px] leading-[1.35] text-[var(--nx-ink-3)]">
          {marked && !on ? `没开，${grant.effect}` : grant.purpose}
        </span>
      </div>
    </li>
  );
}
