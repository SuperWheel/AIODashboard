import type { ReactNode } from "react";
import { GlideThumb, Presence, SwitchKnob } from "../motion";
import { Check, ChevronRight } from "../home/icons";
import { GROUPS, type GroupKey, type RowKey } from "./catalog";
import { GroupIcon } from "./icons";

export const CARD = "nx-glass flex flex-none flex-col rounded-[26px] px-[8px] py-[6px]";

export function Group({ group, children }: { group: GroupKey; children: ReactNode }) {
  return (
    <Presence as="section" open appear preset="rise" className={CARD}>
      <div className="flex min-h-[34px] items-center gap-[6px] pt-[4px] pr-[6px] pl-[10px] text-[var(--nx-ink-3)]">
        <GroupIcon group={group} size={17} />
        <h2 className="m-0 flex-1 text-[14px] leading-[1.2] font-semibold tracking-[0.2px]">
          {GROUPS[group]}
        </h2>
      </div>
      {children}
    </Presence>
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
  "relative isolate box-border flex min-h-[52px] w-full items-center gap-[12px] rounded-[18px] py-[7px] pr-[8px] pl-[10px] text-left";

export function Highlight({ active }: { active: boolean }) {
  return (
    <Presence
      as="span"
      aria-hidden="true"
      open={active}
      appear
      className="pointer-events-none absolute inset-0 -z-10 rounded-[18px] bg-[color-mix(in_srgb,var(--ac)_14%,transparent)]"
    />
  );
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
    <div data-setting={row} className={ROW}>
      <Highlight active={flash === row} />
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
}: RowProps & { value?: ReactNode; onOpen: () => void }) {
  return (
    <button
      type="button"
      data-setting={row}
      className={ROW}
      data-press="row"
      onClick={onOpen}
    >
      <Highlight active={flash === row} />
      <RowText name={name} detail={detail} />
      {value && <RowValue>{value}</RowValue>}
      <RowArrow />
    </button>
  );
}

export function Switch({
  label,
  on,
  disabled = false,
  onChange,
}: {
  label: string;
  on: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className="relative mr-[4px] flex h-[30px] w-[50px] flex-none rounded-[15px] after:absolute after:-inset-[8px] disabled:cursor-default disabled:opacity-45"
    >
      <SwitchKnob
        on={on}
        style={{
          backgroundColor: on ? "color-mix(in srgb, var(--ac) 62%, #4a5a66)" : "rgb(20 24 33 / 0.16)",
        }}
      />
    </button>
  );
}

/** 行尾的小按钮：「立即同步」「开启」 */
export function RowButton({ disabled, onClick, children }: {
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="h-[40px] flex-none rounded-[22px] bg-[color-mix(in_srgb,var(--ac)_13%,#fff)] px-[16px] text-[14px] font-bold text-[var(--aci)] disabled:cursor-default disabled:opacity-55"
    >
      {children}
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
              className="relative flex size-[26px] items-center justify-center rounded-full text-white"
              style={{ background: color }}
            >
              <Presence
                as="span"
                open={active}
                preset="scale"
                className="absolute inset-0 flex items-center justify-center rounded-full"
                style={{ outline: "2px solid var(--aci)", outlineOffset: 2.5 }}
              >
                <Check size={13} />
              </Presence>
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
    <GlideThumb
      activeKey={value}
      role="group"
      aria-label={label}
      className="flex h-[40px] flex-none rounded-[20px] bg-[rgb(20_24_33/0.06)] p-[4px]"
    >
      {options.map(({ key, name }) => {
        const active = key === value;
        return (
          <button
            key={key}
            data-thumb-key={key}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(key)}
            className={`rounded-[16px] px-[12px] text-[14px] ${
              active ? "font-bold" : "font-medium text-[var(--nx-ink-2)]"
            }`}
          >
            {name}
          </button>
        );
      })}
    </GlideThumb>
  );
}
