import { useState } from "react";
import { SwapView } from "../motion";
import { DAY_KIND_TEXT } from "./days";
import { Sheet } from "./ui";
import { DayForm } from "./DaySheet";
import { TodoForm, type TodoSheetProps } from "./TodoSheet";
import type { DayFormValue, DayKind, SheetCarry, SheetKind, TodoFormValue } from "./types";

/**
 * 日历「+」用的整套新建面板：待办、日程、生日、纪念日、倒数日之间切换，名称、备注和日期跟着过去。
 * 待办和日程是同一张表单，在它里面切换，其余内容也都留着。
 * 单独用 TodoSheet、DaySheet 也可以，这里只是把切换接好。
 */
export function CreateSheet({
  open = true, session, alarm, kind: first = "event", presetDate, initial, onSaveTodo, onSaveDay, ...rest
}: {
  open?: boolean;
  session?: number;
  /** 打开时先选中哪一种 */
  kind?: SheetKind;
  presetDate?: string;
  /** 带进来的名称、备注、日期 */
  initial?: SheetCarry;
  onSaveTodo(value: TodoFormValue): void;
  onSaveDay(value: DayFormValue): void;
} & Pick<TodoSheetProps, "tags" | "onCreateTag" | "onClose" | "hideRemind" | "alarm" | "onEnableRemind" | "saving" | "now">) {
  const [choice, setChoice] = useState<{
    kind: SheetKind;
    carry: SheetCarry;
    /** 待办或日程里填的那一天 */
    taskDay: string | null;
    session?: number;
    turn: number;
  } | null>(null);
  if (choice && (!open || choice.session !== session)) setChoice(null);
  const kind = choice?.kind ?? first;
  const carry = choice?.carry ?? initial;

  const { tags, onCreateTag, ...shared } = rest;
  const dayKind: DayKind | null = kind === "todo" || kind === "event" ? null : kind;
  const common = {
    ...shared,
    presetDate: (dayKind ? carry?.day : choice?.taskDay) ?? presetDate,
    initial: carry ? { title: carry.title, notes: carry.notes } : undefined,
    onSwitchType(next: SheetKind, from: SheetCarry) {
      // 从生日切回来时不要带上出生年份。
      const taskDay = dayKind ? choice?.taskDay ?? null : from.day;
      setChoice({ kind: next, carry: from, taskDay, session, turn: (choice?.turn ?? 0) + 1 });
    },
  };
  return (
    <Sheet open={open} title={dayKind ? `新建${DAY_KIND_TEXT[dayKind]}` : kind === "todo" ? "新建待办" : "新建日程"} onClose={shared.onClose} deferBody={!choice}>
      <SwapView
        key={session}
        swapKey={choice?.turn ?? 0}
        axis="x"
        direction={0}
        className="h-full flex-col"
        style={{ display: "flex" }}
      >
        {dayKind ? (
          <DayForm {...common} title={`新建${DAY_KIND_TEXT[dayKind]}`} kind={dayKind} onSave={onSaveDay} />
        ) : (
          <TodoForm
            {...common}
            initial={{ ...common.initial, kind: kind === "todo" ? "todo" : "event" }}
            mode="new"
            tags={tags}
            alarm={alarm}
            onCreateTag={onCreateTag}
            onSave={onSaveTodo}
          />
        )}
      </SwapView>
    </Sheet>
  );
}
