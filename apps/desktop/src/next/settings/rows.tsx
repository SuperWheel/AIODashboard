import type { ReactNode } from "react";
import { Check, ChevronRight } from "../home/icons";
import { GROUPS, type GroupKey, type RowKey } from "./catalog";
import { GroupIcon } from "./icons";

export const CARD = "nx-glass flex flex-none flex-col rounded-[26px] px-[8px] py-[6px]";

export function Group({ group, children }: { group: GroupKey; children: ReactNode }) {
  return (
    <section className={CARD}>
      <div className="flex min-h-[34px] items-center gap-[6px] pt-[4px] pr-[6px] pl-[10px] text-[var(--nx-ink-3)]">
        <GroupIcon group={group} size={17} />
        <h2 className="m-0 flex-1 text-[14px] leading-[1.2] font-semibold tracking-[0.2px]">
          {GROUPS[group]}
        </h2>
      </div>
      {children}
    </section>
  );
}

interface RowProps {
  row: RowKey;
  name: string;
  detail?: ReactNode;
  /** 从搜索结果跳过来时短暂亮一下 */
  flash: RowKey | null;
}

const ROW =
  "box-border flex min-h-[52px] w-full items-center gap-[12px] rounded-[18px] py-[7px] pr-[8px] pl-[10px] text-left transition-colors duration-300";

function rowLook(row: RowKey, flash: RowKey | null) {
  return {
    background:
      flash === row ? "color-mix(in srgb, var(--ac) 14%, transparent)" : "transparent",
  };
}

function RowText({ name, detail }: { name: string; detail?: ReactNode }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
      <span className="text-[16px] leading-[1.3]">{name}</span>
      {detail && (
        <span className="text-[13px] leading-[1.35] text-[var(--nx-ink-3)] [overflow-wrap:anywhere]">
          {detail}
        </span>
      )}
    </span>
  );
}

export function RowValue({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return (
    <span
      className={`flex-none truncate text-[15px] leading-[1.3] text-[var(--nx-ink-2)] ${wide ? "max-w-[200px]" : "max-w-[150px]"}`}
    >
      {children}
    </span>
  );
}

export function RowArrow() {
  return (
    <span className="-ml-[6px] flex flex-none text-[var(--nx-ink-done-2)]">
      <ChevronRight size={18} />
    </span>
  );
}

/** 右边放控件或只读取值的一行 */
export function Row({ row, name, detail, flash, children }: RowProps & { children?: ReactNode }) {
  return (
    <div data-setting={row} className={ROW} style={rowLook(row, flash)}>
      <RowText name={name} detail={detail} />
      {children}
    </div>
  );
}

/** 点进去有下一步的一行 */
export function LinkRow({
  row,
  name,
  detail,
  flash,
  value,
  onOpen,
}: RowProps & { value?: string; onOpen: () => void }) {
  return (
    <button
      type="button"
      data-setting={row}
      className={ROW}
      style={rowLook(row, flash)}
      onClick={onOpen}
    >
      <RowText name={name} detail={detail} />
      {value && <RowValue>{value}</RowValue>}
      <RowArrow />
    </button>
  );
}

export function Switch({
  label,
  on,
  onChange,
}: {
  label: string;
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className="relative mr-[4px] h-[30px] w-[50px] flex-none rounded-[15px] transition-colors duration-150 after:absolute after:-inset-[8px]"
      style={{
        background: on ? "color-mix(in srgb, var(--ac) 62%, #4a5a66)" : "rgb(20 24 33 / 0.16)",
      }}
    >
      <span
        className="absolute top-[3px] left-[3px] size-[24px] rounded-full bg-white shadow-[0_2px_5px_rgb(24_39_75/0.22)] transition-transform duration-150"
        style={{ transform: on ? "translateX(20px)" : "none" }}
      />
    </button>
  );
}

export function Swatches<K extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { key: K; name: string; color: string }[];
  value: K;
  onChange: (key: K) => void;
}) {
  return (
    <div role="group" aria-label={label} className="-mr-[4px] flex flex-none">
      {options.map(({ key, name, color }) => {
        const active = key === value;
        return (
          <button
            key={key}
            type="button"
            aria-pressed={active}
            aria-label={name}
            onClick={() => onChange(key)}
            className="flex h-[44px] w-[40px] items-center justify-center"
          >
            <span
              className="flex size-[26px] items-center justify-center rounded-full text-white"
              style={{
                background: color,
                outline: active ? "2px solid var(--aci)" : undefined,
                outlineOffset: active ? 2.5 : undefined,
              }}
            >
              {active && <Check size={13} />}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function Segments<K extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { key: K; name: string }[];
  value: K;
  onChange: (key: K) => void;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="flex h-[40px] flex-none rounded-[20px] bg-[rgb(20_24_33/0.06)] p-[4px]"
    >
      {options.map(({ key, name }) => {
        const active = key === value;
        return (
          <button
            key={key}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(key)}
            className={`rounded-[16px] px-[12px] text-[14px] ${
              active ? "font-bold" : "font-medium text-[var(--nx-ink-2)]"
            }`}
            style={
              active
                ? {
                    background: "linear-gradient(180deg, #fff, rgb(255 255 255 / 0.82))",
                    boxShadow: "0 3px 8px rgb(24 39 75 / 0.1), inset 0 1px 0 #fff",
                  }
                : undefined
            }
          >
            {name}
          </button>
        );
      })}
    </div>
  );
}
