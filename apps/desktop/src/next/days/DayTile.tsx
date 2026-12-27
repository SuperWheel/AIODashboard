import type { CSSProperties } from "react";
import { CheckDraw, Presence } from "../motion";
import { tint } from "./color";
import { HomeMark, KindIcon } from "./icons";
import { figure, tileDate, viewLabel } from "./text";
import type { DayView } from "./types";

/** 右上角的小标：首页第几张 / 选首页卡片的序号 / 选要删除的勾 */
export type TileMark =
  | { kind: "home"; place: number }
  | { kind: "pick"; place: number | null }
  | { kind: "delete"; checked: boolean }
  | null;

function Mark({ mark }: { mark: TileMark }) {
  const pick = mark?.kind === "pick" ? mark.place : null;
  const checked = mark?.kind === "delete" && mark.checked;
  return (
    <span aria-hidden="true" className="grid flex-none items-center justify-items-end empty:hidden">
      <Presence
        as="span"
        open={mark?.kind === "home"}
        preset="scale"
        className="nx-num col-start-1 row-start-1 inline-flex h-[20px] items-center gap-[3px] rounded-[10px] bg-[rgb(20_24_33/0.06)] pr-[7px] pl-[6px] text-[11px] leading-none font-bold text-[var(--nx-ink-2)]"
      >
        <HomeMark size={11} />
        {mark?.kind === "home" && mark.place}
      </Presence>
      <Presence as="span" open={mark?.kind === "pick"} preset="scale" className="col-start-1 row-start-1 grid">
        <span className="col-start-1 row-start-1 box-border size-[24px] rounded-full border-[1.8px] border-[var(--nx-box)] bg-white/70" />
        <Presence
          as="span"
          open={pick !== null}
          preset="scale"
          className="nx-num col-start-1 row-start-1 flex size-[24px] items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--ac)_62%,#4a5a66)] text-[13px] leading-none font-extrabold text-white shadow-[0_4px_10px_rgb(24_39_75/0.16)]"
        >
          {pick}
        </Presence>
      </Presence>
      <Presence as="span" open={mark?.kind === "delete"} preset="scale" className="col-start-1 row-start-1 flex">
        <CheckDraw
          checked={checked}
          size="detail"
          round
          tone="danger"
          className={checked ? "shadow-[0_4px_10px_rgb(24_39_75/0.16)]" : ""}
          style={{ borderWidth: 1.8, ...(!checked && { borderColor: "var(--nx-box)", backgroundColor: "rgb(255 255 255 / 0.7)" }) }}
        />
      </Presence>
    </span>
  );
}

function markLabel(mark: TileMark): string {
  if (!mark) return "";
  if (mark.kind === "home") return `，首页第 ${mark.place} 张`;
  if (mark.kind === "delete") return mark.checked ? "，已选" : "，未选";
  return mark.place === null ? "，未选" : `，已选，首页第 ${mark.place} 张`;
}

/** 全部特殊日页里的卡片。 */
export default function DayTile({ view, mark = null, lifted = false, appear, onClick }: {
  view: DayView;
  mark?: TileMark;
  lifted?: boolean;
  appear: boolean;
  onClick?(): void;
}) {
  const { big, unit, word } = figure(view, true);
  const choosing = mark && mark.kind !== "home";
  const picked = mark?.kind === "pick" ? mark.place !== null : mark?.kind === "delete" && mark.checked;
  const pickColor = mark?.kind === "delete"
    ? { "--nx-pick": "color-mix(in srgb, #c64f3f 70%, #fff)" } as CSSProperties
    : undefined;
  return (
    <Presence
      as="button"
      open
      appear={appear}
      preset="rise"
      data-press="card"
      type="button"
      data-day-id={view.day.id}
      data-phase={view.phase}
      data-picked={picked || undefined}
      data-lifted={lifted || undefined}
      aria-pressed={choosing ? Boolean(picked) : undefined}
      aria-label={viewLabel(view) + markLabel(mark)}
      className="nx-day relative box-border flex h-[132px] w-full min-w-0 flex-col overflow-hidden rounded-[24px] py-[13px] pr-[13px] pl-[14px] text-left"
      style={{ ...tint(view), ...pickColor }}
      onClick={onClick}
    >
      <span
        aria-hidden="true"
        className="absolute right-[-16px] bottom-[-20px] flex rotate-[-12deg]"
        style={{ color: "color-mix(in srgb, var(--day) 13%, transparent)" }}
      >
        <KindIcon kind={view.day.kind} size={92} />
      </span>
      <span className="relative flex min-h-[24px] items-center gap-[7px]">
        <span className="nx-day-icon flex"><KindIcon kind={view.day.kind} size={22} /></span>
        <span className="min-w-0 flex-1 truncate text-[14px] leading-[1.2] font-semibold">{view.day.name}</span>
        <Mark mark={mark} />
      </span>
      <span className="flex-1" />
      <span className="relative flex items-baseline gap-[5px]">
        <span
          className={`nx-num nx-day-big leading-[34px] font-extrabold tracking-[-0.6px] whitespace-nowrap ${word ? "text-[26px]" : "text-[34px]"}`}
        >
          {big}
        </span>
        <span className="min-w-0 text-[13px] leading-none font-semibold whitespace-nowrap text-[var(--nx-ink-2)]">{unit}</span>
      </span>
      <span className="nx-num relative mt-[7px] text-[12px] leading-none text-[var(--nx-ink-3)]">{tileDate(view)}</span>
    </Presence>
  );
}
