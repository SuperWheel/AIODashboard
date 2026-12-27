import { useRef } from "react";
import { Check, ChevronDown } from "../../home/icons";
import { ChevronTurn, Collapse, Presence } from "../../motion";
import { FieldLine } from "./Sheet";

/** 点开后在行下面展开单选的一行；只有一项可选时不能点。 */
export default function PickRow({
  label,
  options,
  chosen,
  fallback,
  open,
  onOpen,
  onPick,
}: {
  label: string;
  options: { id: string; name: string }[];
  chosen: string | null;
  /** 没选，或者选的不在名单里时写什么 */
  fallback: string;
  open: boolean;
  onOpen: (open: boolean) => void;
  onPick: (id: string) => void;
}) {
  const row = useRef<HTMLButtonElement>(null);
  const current = options.find((o) => o.id === chosen);
  const fixed = options.length === 0 || (options.length === 1 && current !== undefined);
  const look =
    "box-border flex min-h-[66px] w-full flex-none items-center gap-[8px] rounded-[22px] py-[9px] pr-[16px] pl-[18px] text-left";
  const text = (
    <span className="flex min-w-0 flex-1 flex-col gap-[4px]">
      <span className="text-[13px] leading-[1.2] font-semibold text-[var(--nx-ink-3)]">{label}</span>
      <span
        className={`nx-num truncate text-[16px] leading-[1.35] ${chosen === null ? "text-[#757c89]" : ""}`}
      >
        {current?.name ?? fallback}
      </span>
    </span>
  );
  if (fixed) return <div className={look}>{text}</div>;

  return (
    <>
      <button
        ref={row}
        data-press="row"
        type="button"
        aria-expanded={open}
        onClick={() => onOpen(!open)}
        className={`${look} -outline-offset-2!`}
      >
        {text}
        <ChevronTurn open={open} className={`flex-none ${open ? "text-[var(--aci)]" : "text-[var(--nx-ink-3)]"}`}>
          <ChevronDown size={18} strokeWidth={2.2} />
        </ChevronTurn>
      </button>
      <Collapse open={open} className="flex-none">
        <FieldLine />
        <div role="radiogroup" aria-label={label} className="flex flex-none flex-col py-[4px]">
          {options.map(({ id, name }) => {
            const on = id === chosen;
            return (
              <button
                key={id}
                data-press="row"
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => {
                  onPick(id);
                  onOpen(false);
                  row.current?.focus({ preventScroll: true });
                }}
                className={`flex h-[46px] items-center gap-[8px] pr-[16px] pl-[18px] text-left text-[16px] -outline-offset-2! ${
                  on ? "font-semibold text-[var(--aci)]" : ""
                }`}
              >
                <span className="nx-num min-w-0 flex-1 truncate">{name}</span>
                <Presence as="span" open={on} preset="scale">
                  <Check size={17} strokeWidth={3} />
                </Presence>
              </button>
            );
          })}
        </div>
      </Collapse>
    </>
  );
}
