import { useEffect, useState } from "react";
import { Collapse } from "../motion";
import { AddButton, ChipGrid, Drawer, DrawerContent, DrawerLabel, ExpandRow, Segments, Stepper } from "./Drawer";
import {
  addReminder, canAddReminder, customMinutes, customReminders, leadText, MAX_REMINDERS, momentText, REMIND_PRESETS,
  REMIND_UNITS, remindNote, remindValue, toggleReminder, type RemindUnit,
} from "./remind";
import type { Schedule } from "./types";
import { Card, Divider, ValueRow } from "./ui";

export interface RemindFormProps {
  value: number[];
  /** 提醒的时刻从它往前算：日程是开始，待办是到期 */
  schedule: Schedule;
  onChange(reminders: number[]): void;
}

/** 面板里的「提醒」一行，点了弹出小抽屉。disabled：待办还没有到期日期。 */
export function RemindRow({ autoOpen, disabled, ...form }: RemindFormProps & {
  disabled?: boolean;
  /** 演示用：一进来就打开 */
  autoOpen?: boolean;
}) {
  const [open, setOpen] = useState(false);
  // 等下面的面板先登记好，返回键和焦点才归上面这一层
  useEffect(() => {
    if (autoOpen) setOpen(true);
  }, [autoOpen]);
  return (
    <>
      <ValueRow
        popup
        label="提醒"
        value={disabled ? "先填到期时间" : remindValue(form.value)}
        filled={form.value.length > 0}
        disabled={disabled}
        open={open}
        onClick={(event) => {
          // 正在打字时先收起键盘；关上以后焦点也回到这一行
          event.currentTarget.focus({ preventScroll: true });
          setOpen(true);
        }}
      />
      <Drawer open={open} title="提醒" onClose={() => setOpen(false)}>
        <RemindForm {...form} />
      </Drawer>
    </>
  );
}

const UNITS = REMIND_UNITS.map(({ key, name }) => ({ value: key, text: name }));

/** 抽屉里的内容。改动先留在 list 里，点「确定」才交出去。 */
export function RemindForm({ value, schedule, onChange }: RemindFormProps) {
  const [list, setList] = useState(value);
  const [custom, setCustom] = useState(false);
  const [count, setCount] = useState(2);
  const [unit, setUnit] = useState<RemindUnit>("day");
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
        if (String(list) !== String(value)) onChange(list);
      }}
    >
      <Card>
        <DrawerLabel hint="可以多选">{label}</DrawerLabel>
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
    </DrawerContent>
  );
}
