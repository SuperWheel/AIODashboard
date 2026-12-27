import DayChip from "../DayChip";
import DayRow from "../DayRow";
import { DAY_COLORS } from "../color";
import { KindIcon } from "../icons";
import { viewDay } from "../schedule";
import { KIND_LABEL } from "../text";
import type { DayKind } from "../types";
import { DEMO_TODAY, demoDays } from "./source";

const day = (id: string) => demoDays().find((d) => d.id === id)!;
const ROWS: [string, string][] = [["mom", "2026-12-31"], ["together", "2026-12-27"], ["defense", "2027-03-15"]];
const ICONS: [DayKind, string][] = [["birthday", DAY_COLORS[0]], ["anniversary", DAY_COLORS[1]], ["countdown", DAY_COLORS[3]]];
const LABEL = "text-[13px] leading-none font-semibold text-[var(--nx-ink-3)]";

/** 画板 GlassDays；最后多一组设计稿没画的「已经过了」。 */
export default function Spec() {
  const past = viewDay(day("defense"), "2027-03-18");
  return (
    <div className="nx-scroll absolute inset-0 box-border flex flex-col gap-[18px] overflow-y-auto px-[22px] pt-[48px] pb-[24px] *:flex-none">
      <header className="flex min-h-[46px] items-center">
        <h1 className="m-0 text-[32px] leading-[1.1] font-bold tracking-[-0.3px]">特殊日卡片</h1>
      </header>
      <div className="flex flex-col gap-[10px]">
        <div className={LABEL}>图标 · 和导航栏同一种画法，颜色跟着每个特殊日</div>
        <div className="nx-glass box-border flex h-[78px] items-center rounded-[22px]">
          {ICONS.map(([kind, color]) => (
            <div key={kind} className="flex flex-1 flex-col items-center gap-[7px]">
              <span className="flex gap-[10px] text-[var(--nx-idle)]">
                <KindIcon kind={kind} size={28} />
                <span className="flex" style={{ color }}><KindIcon kind={kind} size={28} /></span>
              </span>
              <span className="text-[13px] leading-none font-semibold">{KIND_LABEL[kind]}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-[10px]">
        <div className={LABEL}>平时</div>
        <div className={LABEL}>当天</div>
        {ROWS.flatMap(([id, on]) => [DEMO_TODAY, on].map((today) => (
          <DayChip key={id + today} view={viewDay(day(id), today)} />
        )))}
      </div>
      <div className="flex flex-col gap-[10px]">
        <div className={LABEL}>日历里的一行</div>
        <div className="nx-glass flex flex-col gap-[8px] rounded-[28px] p-[10px]">
          <DayRow view={viewDay(day("mom"), DEMO_TODAY)} />
          <DayRow view={viewDay(day("together"), "2026-12-27")} />
          <DayRow view={viewDay(day("defense"), DEMO_TODAY)} />
        </div>
      </div>
      <div className="flex flex-col gap-[10px]">
        <div className={LABEL}>已经过了（设计稿没画）</div>
        <div className="grid grid-cols-2 gap-[10px]"><DayChip view={past} /></div>
        <DayRow view={past} />
      </div>
    </div>
  );
}
