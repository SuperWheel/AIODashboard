import { useState } from "react";
import { KindIcon } from "../days/icons";
import { Collapse } from "../motion";
import { localDay } from "../model/day";
import { REPEAT_TEXT } from "../model/repeat";
import { ColorDots, ColorPalette } from "./ColorPicker";
import {
  DAY_COLORS, DAY_KIND_TEXT, DAY_REMIND_CHOICES, DAY_REPEATS, dayDistance, dayRemindText, defaultDayValue,
  toggleRemindDay,
} from "./days";
import { TrashIcon } from "./icons";
import { DateWheels, TimeWheels } from "./pickers";
import type { DayFormValue, DayKind, SheetCarry, SheetKind } from "./types";
import {
  Card, Choices, Divider, GrowingText, LockNote, Pill, Reveal, Row, Sheet, SheetContent, TypeTabs, useAccordion, useSheetValue, ValueRow,
} from "./ui";

export type DayPanel = "color" | "date" | "repeat" | "remind";

export interface DaySheetProps {
  kind: DayKind;
  /** edit 时标题写「编辑生日」，不显示那排类型 */
  mode?: "new" | "edit";
  open?: boolean;
  session?: number;
  initial?: Partial<Omit<DayFormValue, "kind">>;
  /** 新建时预填的日期；默认今天 */
  presetDate?: string;
  onSave(value: DayFormValue): void;
  onClose(): void;
  /** 只在 edit 里出现；确认窗由调用方弹 */
  onDelete?(): void;
  /** 不传就不显示那排类型 */
  onSwitchType?(kind: SheetKind, carry: SheetCarry): void;
  /** 从系统日历读入的；readonly 时名称、日期、重复改不了 */
  origin?: { readonly: boolean };
  hideRepeat?: boolean;
  hideRemind?: boolean;
  saving?: boolean;
  now?: Date;
  initialPanel?: DayPanel;
}

const PLACEHOLDERS: Record<DayKind, string> = {
  birthday: "谁的生日",
  anniversary: "纪念什么",
  countdown: "在等什么",
};

export function DaySheet(props: DaySheetProps) {
  const title = `${props.mode === "edit" ? "编辑" : "新建"}${DAY_KIND_TEXT[props.kind]}`;
  return (
    <Sheet open={props.open} title={title} onClose={props.onClose}>
      <DayForm key={props.session} {...props} title={title} />
    </Sheet>
  );
}

export function DayForm(props: DaySheetProps & { title: string }) {
  const { kind, mode = "new", onSwitchType, origin } = props;
  const locked = !!origin?.readonly;
  const [now] = useState(() => props.now ?? new Date());
  const today = localDay(now);
  const [value, setValue] = useSheetValue<DayFormValue>(() => ({
    ...defaultDayValue(kind, props.presetDate ?? today),
    ...props.initial,
    kind,
  }));
  const [preset, setPreset] = useState(
    () => DAY_COLORS.find((c) => c.value === value.color)?.value ?? DAY_COLORS[0].value,
  );
  const { current: panel, toggle, set: setPanel } = useAccordion<DayPanel>(props.initialPanel);

  const patch = (part: Partial<DayFormValue>) => setValue((v) => ({ ...v, ...part }));
  const distance = dayDistance(value, today);
  const year = Number(today.slice(0, 4));

  const usePreset = (color: string) => {
    setPreset(color);
    patch({ color });
    if (panel === "color") setPanel(null);
  };

  return (
    <SheetContent
      title={props.title}
      canSave={Boolean(value.title.trim())}
      saving={props.saving}
      onSave={() => props.onSave({ ...value, title: value.title.trim(), notes: value.notes.trim() })}
      onClose={props.onClose}
    >
      {mode === "new" && onSwitchType && (
        <TypeTabs
          value={kind}
          onChange={(next) => onSwitchType(next, { title: value.title, notes: value.notes, day: value.date })}
        />
      )}

      {origin && (
        <LockNote>
          {locked ? "来自系统日历。它所在的日历是只读的，名称、日期和重复改不了，其他照常" : "来自系统日历，名称、日期和重复改了会写回去"}
        </LockNote>
      )}
      <Card>
        <div className="flex min-h-[58px] items-center gap-[10px] px-[18px]">
          <span className="flex flex-none" style={{ color: value.color }}>
            <KindIcon kind={kind} size={24} />
          </span>
          <input
            aria-label="名称"
            value={value.title}
            placeholder={PLACEHOLDERS[kind]}
            readOnly={locked}
            enterKeyHint="done"
            onChange={(e) => patch({ title: e.target.value })}
            onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && e.currentTarget.blur()}
            className="h-[58px] min-w-0 flex-1 bg-transparent text-[18px] leading-[1.3] font-semibold text-ellipsis read-only:text-[#A9AFBA]"
          />
        </div>
        <Divider />
        <div className="flex min-h-[56px] items-center pr-[8px] pl-[18px]">
          <span className="flex-1 text-[16px] leading-[1.3] font-semibold">颜色</span>
          <ColorDots
            value={value.color}
            picking={panel === "color"}
            onPick={usePreset}
            onTogglePalette={() => toggle("color")}
          />
        </div>
        <Reveal open={panel === "color"} last>
          <ColorPalette value={value.color} onChange={(color) => patch({ color })} onUsePreset={() => usePreset(preset)} />
        </Reveal>
      </Card>

      <Card>
        <Row label="日期" tall>
          <span className="text-[14px] leading-none whitespace-nowrap text-[var(--nx-ink-2)]">
            {distance.before}
            {distance.n !== null && (
              <>
                {" "}
                <b className="nx-num font-bold text-[var(--aci)]">{distance.n}</b> 天
              </>
            )}
          </span>
          <Pill open={panel === "date"} disabled={locked} label={`日期：${value.date}`} onClick={() => toggle("date")}>
            {value.date.replaceAll("-", "/")}
          </Pill>
        </Row>
        <Reveal open={panel === "date"} last={props.hideRepeat}>
          <DateWheels
            value={value.date}
            fallback={value.date}
            years={kind === "countdown" ? [year - 10, year + 50] : [year - 120, year + 10]}
            onChange={(date) => patch({ date })}
          />
        </Reveal>
        {!props.hideRepeat && (
          <>
            <ValueRow label="重复" tall value={REPEAT_TEXT[value.repeat]} open={panel === "repeat"} disabled={locked} onClick={() => toggle("repeat")} />
            <Reveal open={panel === "repeat"} last>
              <Choices
                label="重复"
                options={[...new Set([...DAY_REPEATS, value.repeat])].map((r) => ({ value: r, text: REPEAT_TEXT[r] }))}
                isOn={(r) => r === value.repeat}
                onPick={(repeat) => patch({ repeat })}
              />
            </Reveal>
          </>
        )}
      </Card>

      {!props.hideRemind && (
        <Card>
          <ValueRow label="提醒" tall value={dayRemindText(value.remind)} open={panel === "remind"} onClick={() => toggle("remind")} />
          <Reveal open={panel === "remind"} last>
            <Choices
              label="提醒"
              options={[
                { value: null as number | null, text: "不提醒" },
                ...[...new Set([...DAY_REMIND_CHOICES, ...(value.remind?.days_before ?? [])])]
                  .sort((a, b) => a - b)
                  .map((n) => ({ value: n as number | null, text: n === 0 ? "当天" : `提前 ${n} 天` })),
              ]}
              isOn={(n) => (n === null ? !value.remind : Boolean(value.remind?.days_before.includes(n)))}
              onPick={(n) => patch({ remind: n === null ? null : toggleRemindDay(value.remind, n) })}
            />
            <Collapse open={!!value.remind}>
              <TimeWheels
                value={value.remind?.time ?? null}
                fallback="09:00"
                onChange={(time) =>
                  setValue((v) => ({ ...v, remind: v.remind && { ...v.remind, time } }))
                }
              />
            </Collapse>
          </Reveal>
        </Card>
      )}

      <Card>
        <GrowingText
          label="备注"
          placeholder="备注"
          value={value.notes}
          onChange={(notes) => patch({ notes })}
          className="min-h-[56px] px-[18px] py-[17px] text-[16px] leading-[1.35] text-[#2E3542]"
        />
      </Card>

      {mode === "edit" && props.onDelete && (
        <button
          type="button"
          data-press="row"
          onClick={props.onDelete}
          className="box-border flex h-[52px] w-full flex-none items-center justify-center gap-[8px] rounded-[22px] border border-transparent bg-[#C64F3F] text-[16px] leading-none font-semibold text-white shadow-[0_6px_14px_rgb(24_39_75/0.12),inset_0_1px_0_rgb(255_255_255/0.3)]"
        >
          <TrashIcon size={20} />
          删除{DAY_KIND_TEXT[kind]}
        </button>
      )}
    </SheetContent>
  );
}
