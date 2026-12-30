import type { HeatCell, HeatLevel, HeatmapModel } from "../model/types";
import { StaggerCells } from "../motion";

const LEVELS: HeatLevel[] = [0, 1, 2, 3, 4];
const EMPTY_RING = "inset 0 0 0 1px rgb(20 24 33 / 0.05)";

const swatch = (level: HeatLevel) => ({
  background: `var(--nx-heat-${level})`,
  boxShadow: level === 0 ? EMPTY_RING : undefined,
});

function cellStyle(cell: HeatCell) {
  if (cell.isFuture) return { background: "var(--nx-heat-future)" };
  return {
    ...swatch(cell.level),
    outline: cell.isToday ? "2px solid var(--aci)" : undefined,
    outlineOffset: cell.isToday ? "1.5px" : undefined,
  };
}

export default function Heatmap({ model }: { model: HeatmapModel }) {
  return (
    <div className="flex flex-col gap-2">
      <StaggerCells
        playKey="home-heatmap"
        order="diagonal"
        columns={7}
        inView
        role="img"
        aria-label={`过去 20 周每天完成的待办数量，颜色越深完成越多。共 ${model.total} 件，连续 ${model.streak} 天`}
        className="grid grid-flow-col grid-cols-[repeat(20,13px)] grid-rows-[repeat(7,13px)] justify-between gap-y-[4.5px]"
      >
        {model.cells.map((cell) => (
          <span key={cell.day} className="rounded-[4px]" style={cellStyle(cell)} />
        ))}
      </StaggerCells>
      <div className="flex items-center gap-1.5 text-[12px] leading-none text-[var(--nx-ink-3)]">
        <span>
          过去 20 周做完{" "}
          <span className="nx-num font-bold text-[var(--nx-ink)]">{model.total}</span> 件 · 连续{" "}
          <span className="nx-num font-bold text-[var(--nx-ink)]">{model.streak}</span> 天
        </span>
        <span className="flex-1" />
        <span>少</span>
        {LEVELS.map((level) => (
          <span key={level} className="size-[11px] rounded-[3.5px]" style={swatch(level)} />
        ))}
        <span>多</span>
      </div>
    </div>
  );
}
