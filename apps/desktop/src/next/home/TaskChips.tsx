import type { TaskChip } from "../model/types";

const base =
  "mr-[6px] inline-flex h-[22px] items-center gap-[5px] rounded-[11px] px-[8px] align-top text-[12px] leading-none whitespace-nowrap";

function Chip({ chip, done }: { chip: TaskChip; done: boolean }) {
  if (chip.kind === "tag") {
    return (
      <span
        className={`${base} pl-[7px] font-semibold`}
        style={{
          background: `color-mix(in srgb, ${chip.color} ${done ? 6 : 10}%, #fff)`,
          color: done ? "var(--nx-ink-done)" : "var(--nx-ink-2)",
        }}
      >
        <span
          aria-hidden="true"
          className={`size-[6px] rounded-full ${done ? "opacity-50" : ""}`}
          style={{ background: chip.color }}
        />
        {chip.text}
      </span>
    );
  }
  if (chip.kind === "ongoing") {
    return (
      <span
        className={`${base} bg-[color-mix(in_srgb,var(--ac)_12%,#fff)] pl-[7px] font-bold text-[var(--aci)]`}
      >
        <span aria-hidden="true" className="size-[6px] rounded-full bg-[var(--ac)]" />
        {chip.text}
      </span>
    );
  }
  const look = {
    overdue: "bg-[color-mix(in_srgb,var(--nx-late-box)_13%,#fff)] font-bold text-[var(--nx-late)]",
    time: "bg-[rgb(20_24_33/0.065)] font-semibold text-[#3d4553]",
    meta: "bg-[rgb(20_24_33/0.04)] font-medium text-[var(--nx-ink-3)]",
  }[chip.kind];
  return (
    <span
      className={`nx-num ${base} ${
        done ? "bg-[rgb(20_24_33/0.04)] font-medium text-[var(--nx-ink-done-2)]" : look
      }`}
    >
      {chip.text}
    </span>
  );
}

/** 胶囊是行内块，放不下时浏览器整枚隐藏并在末尾显示「…」。 */
export default function TaskChips({ chips, done }: { chips: TaskChip[]; done: boolean }) {
  if (chips.length === 0) return null;
  return (
    <div className="h-[22px] truncate text-[13px] leading-[22px] text-[var(--nx-ink-3)]">
      {chips.map((chip) => (
        <Chip key={chip.kind + chip.text} chip={chip} done={done} />
      ))}
    </div>
  );
}
