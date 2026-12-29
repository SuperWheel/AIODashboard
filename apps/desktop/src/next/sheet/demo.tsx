import "@fontsource-variable/manrope";
import { useState } from "react";
import ReactDOM from "react-dom/client";
import "../../styles.css";
import "../tokens.css";
import { MotionRoot } from "../motion";
import { CreateSheet } from "./CreateSheet";
import { DaySheet } from "./DaySheet";
import { SAMPLE_BOARDS, SAMPLE_NOW, SAMPLE_TAGS, createSampleTag, type SampleBoard } from "./samples";
import { scheduleText } from "../model/schedule";
import { TodoSheet } from "./TodoSheet";
import type { DayFormValue, SheetCarry, SheetKind, TodoFormValue } from "./types";
import { toCreateParams, todoChanges, EMPTY_TODO } from "./value";

/**
 * 面板的独立演示页，只在开发时用：/src/next/sheet/demo.html
 * ?board=GlassTodoEdit 直接停在某块画板的状态，?bare 只留手机画面。
 */
function BoardSheet({
  board, open, onClose, onLog, onCarry,
}: {
  board: SampleBoard;
  open: boolean;
  onClose(): void;
  onLog(text: string): void;
  onCarry(kind: SheetKind, carry: SheetCarry): void;
}) {
  const shared = { open, onClose, now: SAMPLE_NOW };
  if (board.form === "day") {
    return (
      <DaySheet
        {...shared}
        {...board}
        onSwitchType={onCarry}
        onSave={(value: DayFormValue) => {
          onLog(JSON.stringify(value, null, 1));
          onClose();
        }}
      />
    );
  }
  return (
    <TodoSheet
      {...shared}
      {...board}
      tags={SAMPLE_TAGS}
      onCreateTag={createSampleTag}
      onDelete={() => {
        onLog("点了删除，这里该弹确认窗");
        onClose();
      }}
      onSave={(value: TodoFormValue) => {
        const text = scheduleText(value.schedule, "2026-12-26") || "没有日期";
        const sent =
          board.mode === "edit" ? todoChanges({ ...EMPTY_TODO, ...board.initial }, value) : toCreateParams(value);
        onLog(`列表里显示：${text}\n${JSON.stringify(sent, null, 1)}`);
        onClose();
      }}
    />
  );
}

/** 日历的加号是 CreateSheet，不在 SAMPLE_BOARDS 里 */
const CALENDAR_ADD = "GlassSplitCalNew";

function Demo() {
  const query = new URLSearchParams(location.search);
  const [key, setKey] = useState(query.get("board") ?? "GlassTodoNew");
  const [open, setOpen] = useState(true);
  const [round, setRound] = useState(0);
  const [log, setLog] = useState("");
  // 切过类型之后交给 CreateSheet，和日历页的真实接法一样
  const [live, setLive] = useState<SheetKind | null>(key === CALENDAR_ADD ? "event" : null);
  const [carry, setCarry] = useState<SheetCarry>();
  const show = (next: string | null, kind: SheetKind | null = null, from?: SheetCarry) => {
    if (next) setKey(next);
    setLive(kind);
    setCarry(from);
    setRound((n) => n + 1);
    setOpen(true);
  };

  const phone = (
    <MotionRoot className="nx relative h-[844px] w-[390px] overflow-hidden" data-phone reduced={query.has("bare") || undefined}>
      <div className="flex h-full flex-col items-center justify-center gap-[12px]">
        <button type="button" onClick={() => show(null, live)} className="nx-btn-quiet h-[44px] rounded-[22px] px-[18px] font-semibold">
          再打开一次
        </button>
      </div>
      {live ? (
        <CreateSheet
          key={round}
          kind={live}
          initial={carry}
          open={open}
          presetDate="2026-12-27"
          tags={SAMPLE_TAGS}
          onCreateTag={createSampleTag}
          now={SAMPLE_NOW}
          onClose={() => setOpen(false)}
          onSaveTodo={(v) => { setLog(JSON.stringify(toCreateParams(v), null, 1)); setOpen(false); }}
          onSaveDay={(v) => { setLog(JSON.stringify(v, null, 1)); setOpen(false); }}
        />
      ) : (
        <BoardSheet
          key={`${key}-${round}`}
          board={(SAMPLE_BOARDS[key] ?? SAMPLE_BOARDS.GlassTodoNew).sheet}
          open={open}
          onClose={() => setOpen(false)}
          onLog={setLog}
          onCarry={(kind, from) => show(null, kind, from)}
        />
      )}
    </MotionRoot>
  );
  if (query.has("bare")) return phone;
  return (
    <div className="flex min-h-full flex-wrap items-start justify-center gap-[40px] bg-[#E9ECEF] p-[32px] text-[#141821]">
      <div className="overflow-hidden rounded-[36px] shadow-[0_20px_60px_rgb(24_39_75/0.18)]">{phone}</div>
      <aside className="flex w-[320px] flex-col gap-[16px] text-[14px] leading-[1.6]">
        <h1 className="m-0 text-[18px] font-bold">新建与编辑面板</h1>
        <p className="m-0 text-[#4A5262]">「现在」固定在 2026-12-26 14:20，和设计稿一致。保存后下面列出交给后端的内容。</p>
        <div className="flex flex-wrap gap-[8px]">
          {Object.entries(SAMPLE_BOARDS).map(([board, { name }]) => (
            <button
              key={board}
              type="button"
              aria-pressed={board === key && !live}
              onClick={() => show(board)}
              className={`rounded-[10px] px-[12px] py-[7px] ${board === key && !live ? "bg-[#04704E] text-white" : "bg-white"}`}
            >
              {name}
            </button>
          ))}
          <button type="button" aria-pressed={live !== null} onClick={() => show(null, "event")} className={`rounded-[10px] px-[12px] py-[7px] ${live ? "bg-[#04704E] text-white" : "bg-white"}`}>
            日历「+」完整流程
          </button>
        </div>
        {log && <pre data-log className="m-0 max-h-[420px] overflow-auto rounded-[10px] bg-white p-[12px] text-[12px] whitespace-pre-wrap">{log}</pre>}
      </aside>
    </div>
  );
}

ReactDOM.createRoot(document.getElementById("root")!).render(<Demo />);
