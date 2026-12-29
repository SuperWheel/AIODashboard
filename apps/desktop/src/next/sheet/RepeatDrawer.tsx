import { useEffect, useState } from "react";
import { REPEAT_TEXT, repeatText, sameRepeat, type RepeatRule } from "../model/repeat";
import { Collapse } from "../motion";
import { ChipGrid, Drawer, DrawerContent, DrawerLabel, ExpandRow, RoundToggle, Segments, Stepper } from "./Drawer";
import * as repeat from "./repeat";
import type { ScheduleDraft } from "./schedule";
import { Card, Divider, ValueRow } from "./ui";

export interface RepeatFormProps {
  value: RepeatRule;
  /** 面板上填的日期：各次从它推算，也用来判断一次会不会太长 */
  schedule: ScheduleDraft;
  today: string;
  onChange(rule: RepeatRule): void;
}

/** 面板里的「重复」一行，点了弹出小抽屉。开合的状态留在这里，不牵动整张表单。 */
export function RepeatRow({ autoOpen, ...form }: RepeatFormProps & {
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
        label="重复"
        value={repeatText(form.value)}
        filled={form.value.unit !== "none"}
        open={open}
        onClick={(event) => {
          // 正在打字时先收起键盘；关上以后焦点也回到这一行
          event.currentTarget.focus({ preventScroll: true });
          setOpen(true);
        }}
      />
      <Drawer open={open} title="重复" onClose={() => setOpen(false)}>
        <RepeatForm {...form} />
      </Drawer>
    </>
  );
}

const CHIPS = repeat.PRESETS.map(({ key }) => ({
  value: key,
  text: key === "workdays" ? "工作日" : REPEAT_TEXT[key],
}));
const UNITS = repeat.UNITS.map(({ key, name }) => ({ value: key, text: name }));
const LEAD = "w-[16px] flex-none text-[15px] leading-none text-[var(--nx-ink-2)]";

/** 抽屉里的内容。改动先留在 rule 里，点「确定」才交出去。 */
export function RepeatForm({ value, schedule, today, onChange }: RepeatFormProps) {
  const [rule, setRule] = useState(value);
  const preset = repeat.presetOf(rule);
  const [custom, setCustom] = useState(preset === null);
  const day = repeat.repeatDay(schedule) ?? today;
  const picked = repeat.pickedWeekdays(rule, day);
  const problem = repeat.repeatProblem(schedule, rule);

  const pickPreset = (key: repeat.RepeatPreset) => {
    setRule(repeat.presetRule(key));
    if (key === "none") setCustom(false);
  };
  const toggleCustom = () => {
    if (!custom) setRule(repeat.customStart(rule));
    setCustom(!custom);
  };

  return (
    <DrawerContent
      note={problem ?? repeat.repeatNote(rule, schedule, today)}
      warn={problem !== null}
      onConfirm={() => {
        if (!sameRepeat(rule, value)) onChange(rule);
      }}
    >
      <Card>
        <DrawerLabel>多久重复一次</DrawerLabel>
        <ChipGrid label="多久重复一次" columns={3} options={CHIPS} value={preset} onChange={pickPreset} />
        <Divider />
        <ExpandRow
          label="自定义"
          value={custom || preset === null ? repeatText(rule) : "间隔、周几"}
          open={custom}
          active={custom || preset === null}
          onClick={toggleCustom}
        />
        <Collapse open={custom} innerClassName="pr-[16px] pb-[14px] pl-[18px]">
          <div className="flex items-center gap-[10px]">
            <span aria-hidden="true" className={LEAD}>每</span>
            <Stepper
              label="间隔"
              value={rule.interval}
              min={1}
              max={repeat.MAX_INTERVAL}
              onStep={(by) => setRule(repeat.stepInterval(rule, by))}
            />
            <Segments
              label="按什么重复"
              options={UNITS}
              value={rule.unit === "none" ? null : rule.unit}
              onChange={(unit) => setRule(repeat.setUnit(rule, unit))}
            />
          </div>
          <Collapse open={rule.unit === "weekly"} innerClassName="flex items-center gap-[10px] pt-[12px]">
            <span aria-hidden="true" className={LEAD}>在</span>
            <div role="group" aria-label="在周几" className="flex min-w-0 flex-1 items-center justify-between">
              {[..."一二三四五六日"].map((name, i) => {
                const on = picked.includes(i + 1);
                return (
                  <RoundToggle
                    key={name}
                    label={`周${name}`}
                    on={on}
                    // 至少留一个
                    locked={on && picked.length === 1}
                    onClick={() => setRule(repeat.toggleWeekday(rule, i + 1, day))}
                  >
                    {name}
                  </RoundToggle>
                );
              })}
            </div>
          </Collapse>
        </Collapse>
      </Card>
    </DrawerContent>
  );
}
