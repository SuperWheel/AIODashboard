import { useRef, useState, type ReactNode } from "react";
import { useClock } from "../../home/useClock";
import { ChevronTurn, Collapse } from "../../motion";
import type { RowKey } from "../../settings/catalog";
import { CARD, Highlight, RowArrow } from "../../settings/rows";
import SubPage, { NOTE } from "../../settings/SubPage";
import type { SystemView } from "../controller";
import type { ExportView } from "../exporting";
import { Remark } from "../Remark";
import { SYSTEM_CALENDAR } from "../types";
import { AppIcon } from "./AppIcon";
import type { HubController, HubView } from "./controller";
import { calendarFacts, entryLine, gapSummary, groupEntries, NO_FACTS } from "./grants";
import { syncedAt, syncedText } from "./synced";
import type { HubEntry } from "./types";
import { CardHead, Dot, Num, PILL, PILL_HIT, PILL_IDLE, PILL_ON, PRIMARY } from "./ui";
import { useFlashRow } from "./useFlashRow";

/** 已连接的超过这么多个才能收起，收起后留这么多 */
const FOLD = 5;

/** 「连接」页：差授权时的提示、已连接、可连接。内容全部来自 hub()。 */
export function HubPage({ hub, view, system, exportView, flash, onFlashed, onBack }: {
  hub: HubController;
  view: HubView;
  system: SystemView;
  exportView: ExportView;
  flash: RowKey | null;
  onFlashed: () => void;
  onBack: () => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const now = useClock().getTime();
  const [folded, setFolded] = useState(false);
  const { entries, failed, busy } = view;
  const { connected, rest } = groupEntries(entries ?? []);
  const gaps = gapSummary(entries ?? []);
  useFlashRow(scroller, flash, entries !== null, onFlashed);

  const row = (entry: HubEntry) => {
    const synced = syncedText(syncedAt(entry.id), now);
    const facts = entry.id === SYSTEM_CALENDAR
      ? calendarFacts(system.calendar, exportView.status, synced) : { ...NO_FACTS, synced };
    return <EntryRow key={entry.id} entry={entry} line={entryLine(entry, facts)} hub={hub} busy={busy} flash={flash} />;
  };

  return (
    <SubPage title="连接" scrollRef={scroller} onBack={onBack}>
      {/* 间距和投影的余地都算在里面，收起时下面的卡片才能连着移上去 */}
      <Collapse
        open={gaps.count > 0}
        className="-mx-[22px] -mt-[18px] -mb-[18px] flex-none"
        innerClassName="px-[22px] pt-[18px] pb-[18px]"
      >
        <section
          aria-label="还没开的授权"
          className="nx-glass box-border flex min-h-[64px] items-center gap-[12px] rounded-[22px] py-[10px] pr-[10px] pl-[16px]"
          style={{
            background: "linear-gradient(180deg, color-mix(in srgb, #b8791f 9%, rgb(255 255 255 / 0.82)) 0%, rgb(255 255 255 / 0.66) 100%)",
            borderColor: "rgb(255 255 255 / 0.9)",
          }}
        >
          <div className="flex min-w-0 flex-1 flex-col gap-[3px]">
            <span className="text-[16px] leading-[1.3] font-semibold">还有 <Num>{gaps.count}</Num> 项授权没开</span>
            <span className="truncate text-[13px] leading-[1.35] text-[var(--nx-ink-3)]">{gaps.text}</span>
          </div>
          <button
            type="button" disabled={busy} onClick={() => void hub.openAll()}
            className={`${PRIMARY} relative h-[40px] rounded-[20px] px-[18px] text-[15px] shadow-[0_4px_10px_rgb(24_39_75/0.12),inset_0_1px_0_rgb(255_255_255/0.3)] after:absolute after:-inset-[2px]`}
          >
            一键开启
          </button>
        </section>
      </Collapse>

      {failed && (
        <section className={CARD}>
          <CardHead title="连接" />
          <Remark action="重试" onAction={() => void hub.load()}>没有读出来有哪些连接。</Remark>
        </section>
      )}
      {connected.length > 0 && (
        <section aria-label="已连接" className={CARD}>
          <CardHead title={<>已连接 · <Num>{connected.length}</Num></>}>
            {connected.length > FOLD && (
              <button
                type="button" aria-expanded={!folded} onClick={() => setFolded(!folded)}
                className="relative flex h-[30px] flex-none items-center gap-[2px] px-[4px] text-[13px] leading-none after:absolute after:-inset-[7px]"
              >
                {folded ? "展开" : "收起"}
                <ChevronTurn open={!folded}>
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M6 9l6 6 6-6" />
                  </svg>
                </ChevronTurn>
              </button>
            )}
          </CardHead>
          {connected.slice(0, FOLD).map(row)}
          <Collapse open={connected.length > FOLD && !folded}>{connected.slice(FOLD).map(row)}</Collapse>
        </section>
      )}
      {rest.length > 0 && (
        <section aria-label="可连接" className={CARD}>
          <CardHead title="可连接" />
          {rest.map(row)}
        </section>
      )}
      {entries && (
        <p className={`${NOTE} mx-[12px] mt-[2px] flex-none`}>
          {connected.length + rest.length > 0 ? "每个连接默认关闭，由你逐个开启。" : "现在还没有可以连接的应用。"}
        </p>
      )}
    </SubPage>
  );
}

const ROW = "relative isolate box-border flex min-h-[64px] w-full items-center gap-[12px] rounded-[18px] p-[8px] text-left";

function EntryRow({ entry, line, hub, busy, flash }: {
  entry: HubEntry;
  line: { text: string; care: boolean };
  hub: HubController;
  busy: boolean;
  flash: RowKey | null;
}) {
  const { id, name, summary, glyph, phase } = entry;
  const key: RowKey = `connector_${id}`;
  const mark = <Highlight active={flash === key} />;
  const body = (sub: ReactNode) => (
    <>
      <AppIcon id={id} glyph={glyph} size={44} />
      <span className="flex min-w-0 flex-1 flex-col gap-[4px]">
        <span className="text-[16px] leading-[1.3] font-semibold">{name}</span>
        <span className="truncate text-[13px] leading-[1.3] text-[var(--nx-ink-3)]">{sub}</span>
      </span>
    </>
  );
  switch (phase) {
    case "connected":
      return (
        <button type="button" data-setting={key} data-press="row" onClick={() => hub.openDetail(id)} className={ROW}>
          {mark}
          {body(<><Dot color={line.care ? "#b8791f" : "var(--ac)"} />{line.text}</>)}
          <RowArrow />
        </button>
      );
    case "paused":
      return (
        <div className={ROW}>
          {mark}
          <button
            type="button" data-setting={key} data-press="row" onClick={() => hub.openDetail(id)}
            className="-my-[8px] flex min-w-0 flex-1 items-center gap-[12px] rounded-[18px] py-[8px] text-left"
          >
            {body("已停用，数据都保留着")}
          </button>
          <button
            type="button" aria-label={`重新连接${name}`} disabled={busy} onClick={() => void hub.start(id)}
            className={`${PILL} ${PILL_HIT} ${PILL_ON}`}
          >
            重新连接
          </button>
        </div>
      );
    case "available":
      return (
        <button
          type="button" data-setting={key} data-press="row" disabled={busy} onClick={() => void hub.start(id)}
          className={`${ROW} disabled:cursor-default`}
        >
          {mark}
          {body(summary)}
          <span className={`${PILL} ${PILL_ON}`}>连接</span>
        </button>
      );
    default:
      return (
        <div data-setting={key} className={ROW}>
          {mark}
          {body(summary)}
          <span className={`${PILL} ${PILL_IDLE}`}>{phase === "mobile_only" ? "仅手机可用" : "还不支持"}</span>
        </div>
      );
  }
}
