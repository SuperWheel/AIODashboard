import { useEffect, useRef, useState } from "react";
import { Collapse, Presence } from "../motion";
import { alarmRow, remindWarning, type AlarmInfo, type AlarmNeed } from "../system/alarm";
import { AddButton, ChipGrid, Drawer, DrawerContent, DrawerLabel, ExpandRow, Segments, Stepper } from "./Drawer";
import {
  addReminder, canAddReminder, customMinutes, customReminders, leadText, MAX_REMINDERS, momentText, REMIND_PRESETS,
  REMIND_UNITS, remindNote, remindValue, toggleReminder, type RemindUnit,
} from "./remind";
import type { Schedule } from "./types";
import { Card, ClearButton, Divider, Switch, ValueRow } from "./ui";

export interface RemindFormProps {
  value: number[];
  /** 提醒的时刻从它往前算：日程是开始，待办是到期 */
  schedule: Schedule;
  /** 不给就没有「闹钟提醒」 */
  alarm?: { on: boolean; /** 这一条原来就开着 */ saved: boolean; info: AlarmInfo; /** 点「去开启」 */ onEnable?(need: AlarmNeed): void };
  onChange(reminders: number[], alarm: boolean): void;
}

/** 面板里的「提醒」一行，点了弹出小抽屉；有提醒时箭头换成清空的叉。disabled：待办还没有到期日期。 */
export function RemindRow({ autoOpen, disabled, coming = false, onEnable, ...form }: RemindFormProps & {
  disabled?: boolean;
  /** 原来存的提醒里还有没到的 */
  coming?: boolean;
  /** 点「现在不会提醒」后面的「开启」 */
  onEnable?(): void;
  /** 演示用：一进来就打开 */
  autoOpen?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const row = useRef<HTMLDivElement>(null);
  // 等下面的面板先登记好，返回键和焦点才归上面这一层
  useEffect(() => {
    if (autoOpen) setOpen(true);
  }, [autoOpen]);
  const { alarm, value } = form;
  const clearable = !disabled && value.length > 0;
  const warning = alarm && value.length > 0 ? remindWarning({ alarm: alarm.saved, coming, info: alarm.info }) : null;
  const ring = alarm?.on && value.length > 0 ? "、闹钟" : "";
  return (
    <>
      <div ref={row} className="relative flex-none">
        <ValueRow
          popup
          label="提醒"
          value={disabled ? "先填到期时间" : `${remindValue(value)}${ring}`}
          filled={value.length > 0}
          disabled={disabled}
          hideArrow={clearable}
          open={open}
          onClick={(event) => {
            // 正在打字时先收起键盘；关上以后焦点也回到这一行
            event.currentTarget.focus({ preventScroll: true });
            setOpen(true);
          }}
        />
        {/* 和「到期」那一行的叉上下对齐 */}
        <span className="pointer-events-none absolute inset-y-0 right-[14px] flex w-[26px] items-center">
          <Presence as="span" open={clearable} preset="scale" className="pointer-events-auto flex">
            <ClearButton
              label="清空提醒"
              onClick={() => {
                // 叉马上就没了，焦点先交给这一行
                row.current?.querySelector("button")?.focus({ preventScroll: true });
                form.onChange([], false);
              }}
            />
          </Presence>
        </span>
      </div>
      {warning && (
        <div className="-mt-[6px] flex min-h-[32px] items-center justify-end gap-[4px] pr-[14px] pl-[18px] text-[13px] leading-[1.3] text-[var(--nx-late)]">
          <span role="status">{warning.text}</span>
          {warning.enable && onEnable && (
            <button type="button" onClick={onEnable} className="-my-[6px] min-h-[44px] px-[10px] text-[14px] font-semibold text-[var(--aci)]">
              开启
            </button>
          )}
        </div>
      )}
      <Drawer open={open} title="提醒" onClose={() => setOpen(false)}>
        <RemindForm {...form} />
      </Drawer>
    </>
  );
}

const UNITS = REMIND_UNITS.map(({ key, name }) => ({ value: key, text: name }));

/** 抽屉里的内容。改动先留在 list 里，点「确定」才交出去。 */
export function RemindForm({ value, schedule, alarm, onChange }: RemindFormProps) {
  const [list, setList] = useState(value);
  const [custom, setCustom] = useState(false);
  const [count, setCount] = useState(2);
  const [unit, setUnit] = useState<RemindUnit>("day");
  const [ringing, setRinging] = useState(alarm?.on ?? false);
  const ring = alarm ? alarmRow({ on: ringing, saved: alarm.saved, reminders: list.length, info: alarm.info }) : null;
  const minutes = customMinutes(count, unit);
  const full = list.length >= MAX_REMINDERS;
  const label = `${schedule.start ? "开始" : "到期"}前多久提醒`;
  const chips = [...REMIND_PRESETS, ...customReminders(list)].map((lead) => ({
    value: lead,
    text: leadText(lead),
    removable: !REMIND_PRESETS.includes(lead),
    disabled: full && !list.includes(lead),
  }));

  return (
    <DrawerContent
      note={`${remindNote(schedule, list)}${full ? `；最多 ${MAX_REMINDERS} 个` : ""}`}
      onConfirm={() => {
        const on = ringing && list.length > 0;
        if (String(list) !== String(value) || on !== (alarm?.on ?? false)) onChange(list, on);
      }}
    >
      <Card>
        <DrawerLabel hint="可以多选" action={list.length > 0 ? { text: "全部取消", onClick: () => setList([]) } : undefined}>
          {label}
        </DrawerLabel>
        <ChipGrid multiple label={label} columns={4} options={chips} value={list} onChange={(_, lead) => setList(toggleReminder(list, lead))} />
        <Divider />
        <ExpandRow
          label="自定义"
          value={!custom ? "自己填提前多久" : minutes === null ? "最多提前 366 天" : momentText(schedule, minutes)}
          open={custom}
          onClick={() => setCustom(!custom)}
        />
        <Collapse open={custom} innerClassName="flex items-center gap-[8px] px-[16px] pb-[14px]">
          <Stepper label="提前多少" value={count} min={1} max={99} onStep={(by) => setCount(count + by)} />
          <Segments<RemindUnit> label="单位" options={UNITS} value={unit} onChange={(next) => setUnit(next)} />
          <AddButton
            label="加上这个提醒"
            disabled={!canAddReminder(list, minutes)}
            onClick={() => minutes !== null && setList(addReminder(list, minutes))}
          />
        </Collapse>
      </Card>
      {ring && (
        <Card>
          <div className="flex min-h-[60px] items-center gap-[12px] py-[8px] pr-[14px] pl-[18px]">
            <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
              <span className="text-[16px] leading-[1.3] font-semibold">闹钟提醒</span>
              <span role="status" className="text-[13px] leading-[1.35] text-[var(--nx-ink-3)]">{ring.note}</span>
            </span>
            {ring.toggle && (
              <Switch label="闹钟提醒" checked={ringing && list.length > 0} disabled={ring.disabled} onChange={setRinging} />
            )}
          </div>
          {ring.lack && (
            <div className="-mt-[6px] flex min-h-[32px] items-center justify-between gap-[4px] pr-[4px] pb-[8px] pl-[18px] text-[13px] leading-[1.3] text-[var(--nx-late)]">
              <span role="status">{ring.lack.text}</span>
              {alarm?.onEnable && (
                <button type="button" onClick={() => alarm.onEnable?.(ring.lack!.need)} className="-my-[6px] min-h-[44px] flex-none px-[10px] text-[14px] font-semibold text-[var(--aci)]">
                  去开启
                </button>
              )}
            </div>
          )}
        </Card>
      )}
    </DrawerContent>
  );
}
