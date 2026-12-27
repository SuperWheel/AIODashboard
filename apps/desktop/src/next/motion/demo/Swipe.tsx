import { useState } from "react";
import { useLongPress } from "../../home/useLongPress";
import { Collapse } from "../Collapse";
import { FlipList } from "../FlipList";
import { SwipeRow } from "../SwipeRow";
import { GlassCard } from "./bits";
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

/** 用首页的长按处理器检验手势共存。例：<Content task={task} toggle={toggle} /> */
function Content({ task, toggle }: { task: DemoTask; toggle(): void }) {
  const [detail, setDetail] = useState(false);
  const press = useLongPress(() => setDetail(true));
  return (
    <div {...press} className="select-none [-webkit-touch-callout:none]">
      <DemoRow task={task} toggle={toggle} />
      <Collapse open={detail}>
        <div className="flex items-center justify-between pr-3 pl-[50px] text-[14px] text-[var(--nx-ink-3)]">
          {task.tag} · {task.done ? "已完成" : "未完成"}
          <button className="h-11 px-2 font-semibold text-[var(--aci)]" onClick={() => setDetail(false)}>收起详情</button>
        </div>
      </Collapse>
    </div>
  );
}

/** 侧滑和确认删除示例。例：<Swipe /> */
export default function Swipe() {
  const [rows, setRows] = useState(tasks);
  const [opened, setOpened] = useState<number>();
  const [confirm, setConfirm] = useState<number>();
  function close() {
    setConfirm(undefined);
    setOpened(undefined);
  }
  return (
    <div className="nx-scroll h-full overflow-y-auto px-[22px] pt-6 pb-14">
      <h1 className="text-[32px] font-bold">待办</h1>
      <p className="mt-2 mb-[18px] text-[14px] leading-6 text-[var(--nx-ink-2)]">
        左滑点垃圾桶，或滑到「松手删除」。长按看详情。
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
            <div key={task.id}>
              <SwipeRow open={opened === task.id} aria-label={task.title} role="group"
                behind={task.id === 0 && <UnderCards />} className={task.id === 0 ? "mb-[9px]" : ""}
                onOpenChange={value => { setOpened(value ? task.id : undefined); setConfirm(undefined); }}
                onDelete={() => { setOpened(task.id); setConfirm(task.id); }}>
                <Content task={task} toggle={() => setRows(rows.map(t => t.id === task.id ? { ...t, done: !t.done } : t))} />
              </SwipeRow>
              <Collapse open={confirm === task.id}>
                <div role="group" aria-label="删除确认" className="flex items-center gap-2 pt-2 pl-3 text-[14px] font-semibold">
                  <span role="status" className="flex-1">删除这条待办？</span>
                  <button type="button" className="h-11 rounded-full bg-black/5 px-4" onClick={close}>取消</button>
                  <button type="button" className="h-11 rounded-full bg-[#C64F3F] px-4 text-white"
                    onClick={() => { setRows(rows.filter(t => t.id !== task.id)); close(); }}>删除</button>
                </div>
              </Collapse>
            </div>
          ))}
        </FlipList>
      </GlassCard>
    </div>
  );
}
