import { useEffect, useState } from "react";
import { DaySheet } from "./DaySheet";
import { TodoSheet, type TodoSheetProps } from "./TodoSheet";
import type { DayFormValue, SheetCarry, SheetKind, TodoFormValue } from "./types";

/**
 * 日历「+」用的整套新建面板：日程、生日、纪念日、倒数日之间切换，名称、备注和日期跟着过去。
 * 单独用 TodoSheet、DaySheet 也可以，这里只是把切换接好。
 */
export function CreateSheet({
  open = true, kind: first = "event", presetDate, initial, onSaveTodo, onSaveDay, ...rest
}: {
  open?: boolean;
  /** 打开时先选中哪一种 */
  kind?: SheetKind;
  presetDate?: string;
  /** 带进来的名称、备注、日期；传了就不再放升起的过渡（从别的面板切过来） */
  initial?: SheetCarry;
  onSaveTodo(value: TodoFormValue): void;
  onSaveDay(value: DayFormValue): void;
} & Pick<TodoSheetProps, "tags" | "onCreateTag" | "onClose" | "hideRepeat" | "hideRemind" | "saving" | "now">) {
  const [kind, setKind] = useState(first);
  const [carry, setCarry] = useState<SheetCarry | null>(initial ?? null);
  // 日程自己的那天单独记着：从生日切回来时不要带上出生年份
  const [eventDay, setEventDay] = useState<string | null>(null);
  // 关掉就回到最初，下次打开从头来
  useEffect(() => {
    if (open) return;
    const timer = setTimeout(() => {
      setKind(first);
      setCarry(null);
      setEventDay(null);
    }, 240);
    return () => clearTimeout(timer);
  }, [open, first]);

  // hideRepeat 只管日程：特殊日的「每年」后端是支持的
  const { tags, onCreateTag, hideRepeat, ...shared } = rest;
  const common = {
    ...shared,
    open,
    enter: !carry,
    presetDate: (kind === "event" ? eventDay : carry?.day) ?? presetDate,
    initial: carry ? { title: carry.title, notes: carry.notes } : undefined,
    onSwitchType(next: SheetKind, from: SheetCarry) {
      if (kind === "event") setEventDay(from.day);
      setCarry(from);
      setKind(next);
    },
  };
  return kind === "event" ? (
    <TodoSheet {...common} mode="event" hideRepeat={hideRepeat} tags={tags} onCreateTag={onCreateTag} onSave={onSaveTodo} />
  ) : (
    <DaySheet key={kind} {...common} kind={kind} onSave={onSaveDay} />
  );
}
