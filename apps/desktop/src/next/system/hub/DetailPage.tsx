import { useCallback, useEffect, useRef, useState, type ComponentType } from "react";
import { useClock } from "../../home/useClock";
import type { RowKey } from "../../settings/catalog";
import { CARD } from "../../settings/rows";
import SubPage from "../../settings/SubPage";
import type { SystemController, SystemView } from "../controller";
import type { Exporting, ExportView } from "../exporting";
import { SYSTEM_CALENDAR } from "../types";
import { AppIcon } from "./AppIcon";
import { CalendarSettings } from "./CalendarSettings";
import type { HubController, HubView } from "./controller";
import { DetailMenu } from "./DetailMenu";
import { gapsOf } from "./grants";
import { syncedAt, syncedText } from "./synced";
import type { Grant, HubEntry } from "./types";
import { CardHead, Dot, FixButton, GrantMark } from "./ui";
import { useFlashRow } from "./useFlashRow";

export interface DetailProps {
  hub: HubController;
  hubView: HubView;
  controller: SystemController;
  view: SystemView;
  exporting: Exporting;
  exportView: ExportView;
  flash: RowKey | null;
  onFlashed: () => void;
}

/** 有专属设置的连接。别的只显示状态和授权 */
const SETTINGS: Record<string, ComponentType<DetailProps & { entry: HubEntry }>> = {
  [SYSTEM_CALENDAR]: CalendarSettings,
};

/** 一个连接的详情，盖在连接页上面。 */
export function DetailPage({ entry, onLeft, ...props }: DetailProps & {
  entry: HubEntry;
  /** 退场动画走完、这一页拿掉以后 */
  onLeft?: (id: string) => void;
}) {
  const { hub, hubView, view, exportView, flash, onFlashed } = props;
  const scroller = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  useFlashRow(scroller, flash, !!view.calendar && !!(exportView.status || exportView.failed), onFlashed);
  const { id, name, summary, glyph, phase } = entry;
  useEffect(() => () => onLeft?.(id), [onLeft, id]);
  const Settings = phase === "connected" ? SETTINGS[id] : undefined;

  return (
    <SubPage
      title={name}
      back="返回连接"
      scrollRef={scroller}
      onBack={hub.closeDetail}
      corner={
        <button
          type="button" data-press="icon" aria-label="更多" aria-haspopup="menu" aria-expanded={!!menu}
          onClick={(event) => setMenu(event.currentTarget)}
          className="nx-glass flex size-[46px] items-center justify-center gap-[3.5px] rounded-full"
        >
          {[0, 1, 2].map((i) => <span key={i} aria-hidden="true" className="size-[4.5px] rounded-full bg-current" />)}
        </button>
      }
      head={
        <div className="flex items-center gap-[16px] px-[4px] pt-[2px]">
          <AppIcon id={id} glyph={glyph} size={64} />
          <div className="flex min-w-0 flex-1 flex-col gap-[6px]">
            <h1 className="m-0 text-[26px] leading-[1.15] font-bold tracking-[-0.2px]">{name}</h1>
            <span className="text-[14px] leading-[1.35] text-[var(--nx-ink-3)]">{summary}</span>
          </div>
        </div>
      }
      layers={<DetailMenu entry={entry} hub={hub} busy={hubView.busy} anchor={menu} onClose={closeMenu} />}
    >
      <StatusCard entry={entry} {...props} />
      {entry.grants.length > 0 && (
        <section aria-label="授权" className={CARD}>
          <CardHead title="授权">
            <span className="nx-num mr-[4px] flex-none text-[13px] leading-none">
              {entry.grants.length - gapsOf(entry).length} / {entry.grants.length} 已开启
            </span>
          </CardHead>
          {entry.grants.map((grant) => (
            <GrantRow
              key={grant.id} grant={grant} busy={hubView.busy}
              onOpen={() => void hub.openGrant(id, grant.id)}
            />
          ))}
        </section>
      )}
      {Settings && <Settings {...props} entry={entry} />}
    </SubPage>
  );
}

const TEXT = "text-[13px] leading-[1.35] text-[var(--nx-ink-3)]";

function StatusCard({ entry, hub, hubView, view, exportView }: DetailProps & { entry: HubEntry }) {
  const now = useClock().getTime();
  const { id, phase, note } = entry;
  const { busy, syncing } = hubView;
  const paused = phase === "paused";
  const syncs = id === SYSTEM_CALENDAR;
  // 开关都关着时没有东西可以同步
  const idle = !paused && syncs && view.calendar?.settings.show === false
    && exportView.status?.state === "off" && !exportView.status.days.on;
  const detail = paused ? "数据都保留着，重新连接后接着用"
    : idle ? "下面的开关都关着"
      : syncedText(syncedAt(id), now) ?? (syncs ? "还没同步过" : note);
  return (
    <section aria-label="状态" className={`${CARD} py-[4px]!`}>
      <div className="box-border flex min-h-[56px] items-center gap-[12px] py-[7px] pr-[4px] pl-[10px]">
        <div aria-live="polite" className="flex min-w-0 flex-1 flex-col gap-[3px]">
          <span className="text-[16px] leading-[1.3] font-semibold">
            <Dot color={paused ? "var(--nx-idle)" : "var(--ac)"} />
            {paused ? "已停用" : "已连接"}
          </span>
          {detail && <span className={TEXT}>{detail}</span>}
        </div>
        {(paused || syncs) && (
          <button
            type="button"
            disabled={busy || idle}
            onClick={() => void (paused ? hub.reconnect(id) : hub.syncNow(id))}
            className="relative h-[40px] flex-none rounded-[22px] bg-[color-mix(in_srgb,var(--ac)_13%,#fff)] px-[16px] text-[15px] leading-none font-semibold text-[var(--aci)] after:absolute after:-inset-[2px] disabled:cursor-default disabled:opacity-55"
          >
            {syncing ? "正在同步" : paused ? "重新连接" : "立即同步"}
          </button>
        )}
      </div>
    </section>
  );
}

function GrantRow({ grant, busy, onOpen }: { grant: Grant; busy: boolean; onOpen: () => void }) {
  const on = grant.access === "granted";
  return (
    <div className="box-border flex min-h-[56px] items-center gap-[12px] px-[8px] py-[7px]">
      <GrantMark on={on} />
      <div className="flex min-w-0 flex-1 flex-col gap-[3px]">
        <span className="text-[16px] leading-[1.3]">{grant.name}</span>
        <span className={TEXT}>{on ? grant.purpose : `没开，${grant.effect}`}</span>
      </div>
      {!on && <FixButton label={grant.name} disabled={busy} onClick={onOpen} />}
    </div>
  );
}
