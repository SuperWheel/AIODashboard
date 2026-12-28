import { useState } from "react";
import { SwapView } from "../motion";
import { DAY_KIND_TEXT } from "./days";
import { Sheet } from "./ui";
import { DayForm } from "./DaySheet";
import { TodoForm, type TodoSheetProps } from "./TodoSheet";
import type { DayFormValue, SheetCarry, SheetKind, TodoFormValue } from "./types";

/**
 * 日历「+」用的整套新建面板：日程、生日、纪念日、倒数日之间切换，名称、备注和日期跟着过去。
 * 单独用 TodoSheet、DaySheet 也可以，这里只是把切换接好。
 */
export function CreateSheet({
  open = true, session, kind: first = "event", presetDate, initial, onSaveTodo, onSaveDay, ...rest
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
} & Pick<TodoSheetProps, "tags" | "onCreateTag" | "onClose" | "hideRepeat" | "hideRemind" | "saving" | "now">) {
  const [choice, setChoice] = useState<{
    kind: SheetKind;
    carry: SheetCarry;
    eventDay: string | null;
    session?: number;
    turn: number;
  } | null>(null);
  if (choice && (!open || choice.session !== session)) setChoice(null);
  const kind = choice?.kind ?? first;
  const carry = choice?.carry ?? initial;

  // hideRepeat 只管日程：特殊日的「每年」后端是支持的
  const { tags, onCreateTag, hideRepeat, ...shared } = rest;
  const title = kind === "event" ? "新建日程" : `新建${DAY_KIND_TEXT[kind]}`;
  const common = {
    ...shared,
    title,
    presetDate: (kind === "event" ? choice?.eventDay : carry?.day) ?? presetDate,
    initial: carry ? { title: carry.title, notes: carry.notes } : undefined,
    onSwitchType(next: SheetKind, from: SheetCarry) {
      // 从生日切回来时不要带上出生年份。
      const eventDay = kind === "event" ? from.day : choice?.eventDay ?? null;
      setChoice({ kind: next, carry: from, eventDay, session, turn: (choice?.turn ?? 0) + 1 });
    },
  };
  return (
    <Sheet open={open} title={title} onClose={shared.onClose} deferBody={!choice}>
      <SwapView
        key={session}
        swapKey={choice?.turn ?? 0}
        axis="x"
        direction={0}
        className="h-full flex-col"
        style={{ display: "flex" }}
      >
        {kind === "event" ? (
          <TodoForm {...common} mode="event" hideRepeat={hideRepeat} tags={tags} onCreateTag={onCreateTag} onSave={onSaveTodo} />
        ) : (
          <DayForm {...common} kind={kind} onSave={onSaveDay} />
        )}
      </SwapView>
    </Sheet>
  );
}
