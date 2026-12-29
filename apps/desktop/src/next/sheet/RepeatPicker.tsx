import { useEffect, useRef, useState } from "react";
import { REPEAT_TEXT, repeatText, type RepeatRule } from "../model/repeat";
import { GlideThumb, Presence, SwapView } from "../motion";
import { BackIcon, MinusIcon, MoreIcon, NextIcon, TickIcon } from "./icons";
import * as repeat from "./repeat";

export interface RepeatPickerProps {
  value: RepeatRule;
  /** 从哪天推算；还没有日期时为 null */
  day: string | null;
  today: string;
  onChange(rule: RepeatRule): void;
}

const FOCUS =
  "has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-[var(--aci)]";
// 看起来 32、36，点击区补到 44
const HIT = "relative after:absolute after:-inset-[4px]";
const ROW = "relative box-border flex h-[44px] w-full items-center gap-[10px] rounded-[14px] pr-[10px] pl-[12px] text-left";
const ROW_ON =
  "bg-[color-mix(in_srgb,var(--ac)_10%,#fff)] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ac)_24%,#fff),inset_0_1px_0_rgb(255_255_255/0.9)]";

/** 「重复」展开后的内容：预设列表和自定义两页。展开时停在当前规则所在的那一页。 */
export function RepeatPicker({ value, day, today, onChange }: RepeatPickerProps) {
  const [page, setPage] = useState<"presets" | "custom">(() => (repeat.presetOf(value) ? "presets" : "custom"));
  const back = useRef<HTMLButtonElement>(null);
  const custom = useRef<HTMLButtonElement>(null);
  const shown = useRef(page);
  useEffect(() => {
    if (shown.current === page) return;
    shown.current = page;
    // 点过的按钮跟着旧的一页离开，焦点接到新的一页上
    (page === "custom" ? back : custom).current?.focus({ preventScroll: true });
  }, [page]);

  const openCustom = () => {
    if (value.unit === "none") onChange({ unit: "weekly", interval: 1, weekdays: [] });
    setPage("custom");
  };
  return (
    <SwapView swapKey={page} axis="x" direction={page === "custom" ? 1 : -1}>
      {page === "custom" ? (
        <CustomPage backRef={back} value={value} day={day ?? today} today={today} onChange={onChange} onBack={() => setPage("presets")} />
      ) : (
        <PresetPage customRef={custom} value={value} day={day} today={today} onChange={onChange} onCustom={openCustom} />
      )}
    </SwapView>
  );
}

function PresetPage({
  value, day, today, onChange, onCustom, customRef,
}: RepeatPickerProps & { onCustom(): void; customRef: React.Ref<HTMLButtonElement> }) {
  const current = repeat.presetOf(value);
  const moved = repeat.movedText(value, day, today);
  return (
    <div className="flex flex-col gap-[2px] px-[8px] pb-[8px]">
      <div role="radiogroup" aria-label="重复" className="flex flex-col gap-[2px]">
        {repeat.PRESETS.map(({ key, rule }) => {
          const on = key === current;
          return (
            <label key={key} data-press="row" className={`${ROW} ${FOCUS} cursor-pointer ${on ? ROW_ON : ""}`}>
              <input type="radio" name="repeat" checked={on} onChange={() => onChange(rule)} className="sr-only" />
              <RowText on={on} text={key === "workdays" ? "工作日" : REPEAT_TEXT[key]} hint={repeat.presetHint(key, day)} />
              <span aria-hidden="true" className="flex w-[20px] flex-none justify-center text-[var(--ac)]">
                <Presence as="span" open={on} preset="scale" className="flex">
                  <TickIcon size={18} />
                </Presence>
              </span>
            </label>
          );
        })}
      </div>
      <div aria-hidden="true" className="mx-[12px] my-[4px] h-px flex-none bg-[rgb(20_24_33/0.08)]" />
      <button
        ref={customRef}
        type="button"
        data-press="row"
        aria-current={current === null || undefined}
        onClick={onCustom}
        className={`${ROW} -outline-offset-2! ${current === null ? ROW_ON : ""}`}
      >
        <RowText on={current === null} text="自定义" hint={current === null ? repeatText(value) : "间隔、星期"} />
        <span aria-hidden="true" className="flex w-[20px] flex-none justify-center text-[var(--nx-ink-3)]">
          <NextIcon size={16} />
        </span>
      </button>
      {moved && (
        <p role="status" className="m-0 px-[12px] pt-[6px] pb-[4px] text-[13px] leading-[1.4] text-[var(--nx-ink-3)]">{moved}</p>
      )}
    </div>
  );
}

function RowText({ on, text, hint }: { on: boolean; text: string; hint: string }) {
  return (
    <>
      <span className={`flex-1 text-[15px] leading-[1.3] whitespace-nowrap ${on ? "font-bold text-[var(--aci)]" : "font-medium text-[#2E3542]"}`}>
        {text}
      </span>
      {hint && (
        <span className={`nx-num min-w-0 truncate text-[13px] leading-[1.3] ${on ? "text-[color-mix(in_srgb,var(--aci)_72%,#fff)]" : "text-[#8A919D]"}`}>
          {hint}
        </span>
      )}
    </>
  );
}

function CustomPage({
  value, day, today, onChange, onBack, backRef,
}: RepeatPickerProps & { day: string; onBack(): void; backRef: React.Ref<HTMLButtonElement> }) {
  const step = "flex size-[36px] flex-none items-center justify-center rounded-full text-[#2E3542] disabled:cursor-default disabled:text-[#A9AFBA]";
  const lead = "w-[16px] flex-none text-[15px] leading-none text-[var(--nx-ink-2)]";
  const picked = repeat.pickedWeekdays(value, day);
  return (
    <div className="flex flex-col gap-[12px] pr-[16px] pb-[14px] pl-[18px]">
      <div className="flex h-[32px] items-center gap-[8px]">
        <button
          ref={backRef}
          type="button"
          data-press="icon"
          aria-label="回到预设"
          onClick={onBack}
          className="relative -ml-[6px] flex size-[32px] flex-none items-center justify-center rounded-full bg-[#EEF1F4] text-[#2E3542] after:absolute after:-inset-[6px]"
        >
          <BackIcon size={16} />
        </button>
        <span className="text-[15px] leading-[1.3] font-semibold">自定义</span>
      </div>

      <div className="flex items-center gap-[10px]">
        <span aria-hidden="true" className={lead}>每</span>
        <div role="group" aria-label="间隔" className="flex h-[36px] flex-none items-center rounded-[18px] bg-[#EEF1F4]">
          <button
            type="button"
            data-press="icon"
            aria-label="间隔减一"
            disabled={value.interval <= 1}
            onClick={() => onChange(repeat.stepInterval(value, -1))}
            className={`${step} ${HIT}`}
          >
            <MinusIcon size={16} />
          </button>
          <span className="nx-num min-w-[24px] text-center text-[16px] leading-none font-bold">{value.interval}</span>
          <button
            type="button"
            data-press="icon"
            aria-label="间隔加一"
            disabled={value.interval >= repeat.MAX_INTERVAL}
            onClick={() => onChange(repeat.stepInterval(value, 1))}
            className={`${step} ${HIT}`}
          >
            <MoreIcon size={16} />
          </button>
        </div>
        <GlideThumb
          activeKey={value.unit}
          role="radiogroup"
          aria-label="按什么重复"
          thumbClassName="bg-none! bg-white! shadow-[0_1px_3px_rgb(24_39_75/0.14),inset_0_1px_0_#fff]!"
          className="box-border grid h-[36px] min-w-0 flex-1 grid-cols-4 rounded-[18px] bg-[#EEF1F4] p-[3px]"
        >
          {repeat.UNITS.map(({ key, name }) => {
            const on = key === value.unit;
            return (
              <label
                key={key}
                data-thumb-key={key}
                className={`relative flex h-[30px] cursor-pointer items-center justify-center rounded-[15px] text-[14px] leading-none after:absolute after:inset-x-0 after:-inset-y-[7px] ${on ? "font-bold text-[var(--nx-ink)]" : "font-medium text-[var(--nx-ink-2)]"} ${FOCUS}`}
              >
                <input type="radio" name="repeat-unit" checked={on} onChange={() => onChange(repeat.setUnit(value, key))} className="sr-only" />
                {name}
              </label>
            );
          })}
        </GlideThumb>
      </div>

      {value.unit === "weekly" && (
        <div className="flex items-center gap-[10px]">
          <span aria-hidden="true" className={lead}>在</span>
          <div role="group" aria-label="在周几" className="flex min-w-0 flex-1 items-center justify-between">
            {[..."一二三四五六日"].map((name, i) => {
              const on = picked.includes(i + 1);
              return (
                <button
                  key={name}
                  type="button"
                  data-press="icon"
                  aria-label={`周${name}`}
                  aria-pressed={on}
                  // 至少留一个
                  aria-disabled={(on && picked.length === 1) || undefined}
                  onClick={() => onChange(repeat.toggleWeekday(value, i + 1, day))}
                  className={`size-[36px] flex-none rounded-full text-[14px] leading-none ${HIT} ${
                    on
                      ? "bg-[var(--ac)] font-bold text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.35),0_3px_8px_color-mix(in_srgb,var(--ac)_30%,transparent)]"
                      : "bg-[#EEF1F4] font-medium text-[#2E3542]"
                  }`}
                >
                  {name}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <p role="status" className="nx-num m-0 text-[13px] leading-[1.4] text-[var(--nx-ink-3)]">
        {repeat.repeatSentence(value, day, today)}
      </p>
    </div>
  );
}
