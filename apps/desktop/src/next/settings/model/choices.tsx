import type { ReactNode } from "react";
import { Check } from "../../home/icons";
import { CARD } from "../rows";

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={CARD}>
      <h2 className="m-0 box-border flex min-h-[34px] items-center pt-[4px] pr-[6px] pl-[10px] text-[14px] leading-[1.2] font-semibold tracking-[0.2px] text-[var(--nx-ink-3)]">
        {title}
      </h2>
      {children}
    </section>
  );
}

const FOCUS =
  "has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-[var(--aci)]";

/** 单选的一行，左边圆点。里面是原生单选框，方向键能用。 */
export function RadioRow({
  group,
  checked,
  title,
  detail,
  onChoose,
}: {
  group: string;
  checked: boolean;
  title: string;
  detail?: ReactNode;
  onChoose: () => void;
}) {
  return (
    <label
      className={`relative box-border flex min-w-0 flex-1 cursor-pointer items-center gap-[12px] rounded-[16px] py-[7px] pr-[8px] pl-[8px] ${detail ? "min-h-[62px]" : "min-h-[52px]"} ${FOCUS}`}
    >
      <input
        type="radio"
        name={group}
        checked={checked}
        onChange={onChoose}
        className="sr-only"
      />
      <span
        aria-hidden="true"
        className="flex size-[24px] flex-none items-center justify-center rounded-full text-white"
        style={
          checked
            ? { background: "color-mix(in srgb, var(--ac) 62%, #4a5a66)" }
            : { boxShadow: "inset 0 0 0 2px #b4bac4" }
        }
      >
        {checked && <Check size={13} />}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-[4px]">
        <span
          className={`nx-num text-[16px] leading-[1.3] [overflow-wrap:anywhere] ${checked ? "font-semibold" : ""}`}
        >
          {title}
        </span>
        {detail && (
          <span className="nx-num flex min-w-0 text-[13px] leading-[1.3] text-[var(--nx-ink-3)]">
            {detail}
          </span>
        )}
      </span>
    </label>
  );
}

/** 等宽分段。disabled 时整段变灰，也不标出选中的那一段。 */
export function SegmentBar<K extends string>({
  label,
  options,
  value,
  disabled,
  onChange,
}: {
  label: string;
  options: { key: K; name: string }[];
  value: K;
  disabled: boolean;
  onChange: (key: K) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-disabled={disabled}
      className="mx-[2px] mt-[4px] mb-[2px] box-border flex h-[44px] rounded-[22px] bg-[rgb(20_24_33/0.06)] p-[4px]"
    >
      {options.map(({ key, name }) => {
        const active = key === value && !disabled;
        return (
          <label
            key={key}
            className={`relative flex flex-1 items-center justify-center rounded-[18px] text-[15px] ${
              disabled
                ? "font-medium text-[var(--nx-idle)]"
                : active
                  ? "font-bold"
                  : "cursor-pointer font-medium text-[var(--nx-ink-2)]"
            } ${FOCUS}`}
            style={
              active
                ? {
                    background: "linear-gradient(180deg, #fff, rgb(255 255 255 / 0.82))",
                    boxShadow: "0 3px 8px rgb(24 39 75 / 0.1), inset 0 1px 0 #fff",
                  }
                : undefined
            }
          >
            <input
              type="radio"
              name={label}
              checked={key === value}
              disabled={disabled}
              onChange={() => onChange(key)}
              className="sr-only"
            />
            {name}
          </label>
        );
      })}
    </div>
  );
}
