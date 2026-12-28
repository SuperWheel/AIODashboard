import { useState } from "react";
import { useLongPress } from "../../home/useLongPress";
import { FlipList } from "../FlipList";
import { Popup } from "../Popup";
import { SwipeRow } from "../SwipeRow";
import { GlassCard, Glyph } from "./bits";
import { DemoRow, examples, UnderCards, type DemoTask } from "./List";

const tasks: DemoTask[] = [
  examples[2], examples[1], examples[0], ...examples.slice(3),
  { id: 7, title: "把书还到图书馆", time: "16:00 前", tag: "学习", done: false },
  { id: 8, title: "和同学核对项目进度", time: "17:00", tag: "工作", done: false },
  { id: 9, title: "取快递", tag: "生活", done: false },
  { id: 10, title: "预习第 7 章", tag: "学习", done: false },
  { id: 11, title: "整理本周的跑步记录", tag: "健康", done: false },
  { id: 12, title: "预约下周的自习室", tag: "学习", done: false },
  { id: 13, title: "准备明天的早餐", tag: "生活", done: false },
];

/** 用首页的长按处理器检验手势共存。例：<Content task={task} toggle={toggle} onDetail={open} /> */
function Content({ task, toggle, onDetail }: { task: DemoTask; toggle(): void; onDetail(): void }) {
  const press = useLongPress(onDetail);
  return (
    <div {...press} className="select-none [-webkit-touch-callout:none]">
      <DemoRow task={task} toggle={toggle} />
    </div>
  );
}

/** 侧滑和确认删除示例。例：<Swipe /> */
export default function Swipe() {
  const [rows, setRows] = useState(tasks);
  const [opened, setOpened] = useState<number>();
  const [confirm, setConfirm] = useState<number>();
  const [detail, setDetail] = useState<DemoTask>();
  // 取消和删除都先把这一行合上；真删时由 FlipList 收起高度。
  function close() {
    setConfirm(undefined);
    setOpened(undefined);
  }
  return (
    <div className="nx-scroll h-full overflow-y-auto px-[22px] pt-6 pb-14">
      <h1 className="text-[32px] font-bold">待办</h1>
      <p className="mt-2 mb-[18px] text-[14px] leading-6 text-[var(--nx-ink-2)]">
        左滑露出编辑和删除，继续滑到「松手删除」。示例中点编辑只收回这一行。长按看详情。
      </p>
      <GlassCard>
        <h2 className="mb-2 flex min-h-9 items-center gap-2 pl-2 text-[19px] font-bold">
          今天
          <span className="nx-num rounded-full bg-black/[.06] px-[7px] text-[12px] leading-[22px]">
            <span className="text-[var(--aci)]">{rows.filter(t => t.done).length}</span> / {rows.length}
          </span>
        </h2>
        <FlipList gap={8}>
          {rows.map(task => (
            <SwipeRow key={task.id} open={opened === task.id} aria-label={task.title} role="group"
              behind={task.id === 0 && <UnderCards />} className={task.id === 0 ? "mb-[9px]" : ""}
              onOpenChange={value => setOpened(value ? task.id : undefined)}
              onEdit={() => setOpened(undefined)}
              onDelete={() => { setOpened(task.id); setConfirm(task.id); }}>
              <Content task={task} onDetail={() => setDetail(task)}
                toggle={() => setRows(rows.map(t => t.id === task.id ? { ...t, done: !t.done } : t))} />
            </SwipeRow>
          ))}
        </FlipList>
      </GlassCard>
      <Popup open={confirm !== undefined} onClose={close} variant="dialog" role="alertdialog" label="删除这条待办"
        scrim="mo-sheet-scrim" className="nx-soft-glass w-[calc(100%-60px)] space-y-4 rounded-[28px] px-4 pt-6 pb-4 text-center font-semibold">
        <span className="mx-auto grid size-12 place-items-center rounded-full bg-[#f9ebe9] text-[#b23a22]"><Glyph name="trash" /></span>
        <h2 className="text-[19px]">删除这条待办？</h2>
        <div className="grid grid-cols-2 gap-2.5">
          <button type="button" className="h-12 rounded-full bg-white shadow-md" onClick={close}>取消</button>
          <button type="button" className="rounded-full bg-[#c64f3f] text-white shadow-md"
            onClick={() => { setRows(rows.filter(t => t.id !== confirm)); close(); }}>删除</button>
        </div>
      </Popup>
      <Popup open={!!detail} onClose={() => setDetail(undefined)} variant="dialog" label="任务详情"
        className="nx-soft-glass w-[calc(100%-32px)] space-y-4 rounded-[28px] px-5 pt-5 pb-5">
        <h2 className="text-[20px] font-semibold">{detail?.title}</h2>
        <p className="text-[14px] text-[var(--nx-ink-3)]">{detail?.tag} · {detail?.done ? "已完成" : "未完成"}</p>
        <button type="button" className="nx-btn-quiet h-11 w-full rounded-full font-semibold" onClick={() => setDetail(undefined)}>关闭</button>
      </Popup>
    </div>
  );
}
