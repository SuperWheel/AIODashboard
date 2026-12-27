import { useRef, useState, type ReactNode } from "react";
import { CheckDraw, DoneFade } from "../CheckDraw";
import { ChevronTurn, Collapse } from "../Collapse";
import { FlipList } from "../FlipList";
import { FoldMore } from "../FoldMore";
import { GlassCard, Glyph, RoundButton, TaskText } from "./bits";

const colors = { 学习: "#4C97D8", 工作: "#C7772B", 生活: "#6A4FBE", 健康: "#C4588F" };
export type DemoTask = {
  id: number; title: string; tag: keyof typeof colors; time?: string; late?: boolean; done: boolean;
};

export const examples: DemoTask[] = [
  { id: 0, title: "回复导师邮件，确认开题时间", late: true, tag: "学习", done: false },
  { id: 1, title: "CPA 财管：第 6 章习题 30 道", time: "20:00", tag: "学习", done: false },
  { id: 2, title: "把评测结果整理成一页结论", time: "16:30", tag: "工作", done: false },
  { id: 3, title: "预约周五的体检", tag: "健康", done: true },
  { id: 4, title: "给妈妈回电话", tag: "生活", done: true },
  { id: 5, title: "晨跑 3 公里", time: "07:00", tag: "健康", done: true },
  { id: 6, title: "提交报销单", tag: "工作", done: true },
];

const steps = ["确认论文选题", "整理开题材料", "核对导师邮箱", "发送邮件"];
const byDone = (a: { done: boolean }, b: { done: boolean }) => Number(a.done) - Number(b.done);

/** 勾选按钮保留 44px 热区。例：<Tick title="晨跑" done={done} toggle={toggle} /> */
function Tick({ done, title, toggle, sub, late }: {
  done: boolean; title: string; toggle(): void; sub?: boolean; late?: boolean;
}) {
  return (
    <button type="button" role="checkbox" aria-checked={done} data-press="icon"
      aria-label={(done ? "取消完成" : "完成") + title} className="grid size-11 shrink-0 place-items-center"
      onClick={toggle}>
      <CheckDraw checked={done} size={sub ? "sub" : "card"} tone={late ? "late" : "theme"} />
    </button>
  );
}

/** 清单和侧滑示例共用行。例：<DemoRow task={task} toggle={toggle} /> */
export function DemoRow({ task, toggle, children }: { task: DemoTask; toggle(): void; children?: ReactNode }) {
  return (
    <DoneFade done={task.done} className="mo-list-demo-row flex min-h-[66px] items-center gap-[2px] py-[9px] pl-1"
      style={{ paddingRight: children ? 4 : 14 }}>
      <Tick {...task} toggle={toggle} />
      <TaskText title={task.title} time={task.time} tag={task.tag} color={colors[task.tag]}>
        {task.late && <span className="mo-list-demo-late">延期 2 天</span>}
        {[0, 1, 6].includes(task.id) && <span className="mo-list-demo-meta">链接 1</span>}
        {task.id === 1 && <span className="mo-list-demo-meta">图片 2</span>}
      </TaskText>
      {children}
    </DoneFade>
  );
}

/** 一对微倾斜的底卡。例：<UnderCards /> */
export function UnderCards() {
  return (
    <span aria-hidden="true" className="mo-list-demo-stack">
      <span style={{ insetInline: 8, background: "color-mix(in srgb, var(--ac) 7%, #F4F6F8)", transform: "translateY(6px) rotate(1.6deg)" }} />
      <span style={{ insetInline: 3, background: "#FBFCFD", transform: "translateY(3px) rotate(-1.5deg)" }} />
    </span>
  );
}

/** 任务清单示例。例：<List /> */
export default function List() {
  const [tasks, setTasks] = useState(examples);
  const [subs, setSubs] = useState(steps.map((title, id) => ({ id, title, done: id < 3 })));
  const [more, setMore] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const nextId = useRef(7);
  const ordered = tasks.slice().sort(byDone);
  const add = () => {
    const id = nextId.current++;
    setTasks([{ id, title: "复习审计笔记 " + (id - 6), tag: "学习", time: "21:00", done: false }, ...tasks]);
  };
  const renderTask = (task: DemoTask) => {
    const parent = task.id === 0;
    const toggle = () => setTasks(tasks.map(t => t.id === task.id ? { ...t, done: !t.done } : t));
    return (
      <div key={task.id} className="relative" style={{ paddingBottom: parent && !expanded ? 9 : 0 }}>
        {parent && !expanded && <div className="absolute inset-x-0 top-0 bottom-[9px]"><UnderCards /></div>}
        <div className="mo-list-demo-front" data-done={task.done} data-stack={parent && !expanded}>
          <DemoRow task={task} toggle={toggle}>
            {parent && (
              <button type="button" aria-label={expanded ? "收起子任务" : "展开子任务"} aria-expanded={expanded}
                className="nx-num flex h-11 items-center gap-[3px] pr-[6px] pl-1 text-[13px] font-bold text-[var(--nx-ink-3)]"
                onClick={() => setExpanded(!expanded)}>
                <span><span className="text-[var(--aci)]">{subs.filter(s => s.done).length}</span>/{subs.length}</span>
                <ChevronTurn open={expanded} />
              </button>
            )}
          </DemoRow>
          {parent && (
            <Collapse open={expanded} innerClassName="pl-[38px] pb-2">
              <FlipList>
                {subs.slice().sort(byDone).map(sub => (
                  <DoneFade key={sub.id} done={sub.done} className="flex min-h-[44px] items-center text-[15px]">
                    <Tick {...sub} sub toggle={() => setSubs(subs.map(s => s.id === sub.id ? { ...s, done: !s.done } : s))} />
                    {sub.title}
                  </DoneFade>
                ))}
              </FlipList>
            </Collapse>
          )}
        </div>
      </div>
    );
  };
  return (
    <div className="nx-scroll h-full overflow-y-auto px-[22px] pt-6 pb-14">
      <div className="mb-[18px] flex items-center gap-2">
        <h1 className="flex-1 text-[32px] font-bold">任务清单</h1>
        <RoundButton aria-label="移除首项" disabled={!tasks.length}
          onClick={() => setTasks(tasks.filter(t => t.id !== ordered[0].id))}><Glyph name="trash" /></RoundButton>
        <RoundButton aria-label="添加待办" onClick={add}><Glyph name="plus" /></RoundButton>
      </div>
      <GlassCard>
        <h2 className="mb-2 flex min-h-9 items-center gap-2 pl-2 text-[19px] font-bold">
          今天
          <span className="nx-num rounded-full bg-black/[.06] px-[7px] text-[12px] leading-[22px]">
            <span className="text-[var(--aci)]">{tasks.filter(t => t.done).length}</span> / {tasks.length}
          </span>
        </h2>
        <FlipList gap={8}>{ordered.slice(0, 5).map(renderTask)}</FlipList>
        <FoldMore expanded={more} onToggle={() => setMore(!more)} hiddenCount={Math.max(0, tasks.length - 5)}
          className={tasks.length > 5 ? "mt-2" : ""}>
          <FlipList gap={8}>{ordered.slice(5).map(renderTask)}</FlipList>
        </FoldMore>
      </GlassCard>
      <p className="mt-4 px-2 text-[13px] leading-6 text-[var(--nx-ink-3)]">
        勾选后，已完成的任务会移到下方。点右上角的垃圾桶移除第一项。
      </p>
    </div>
  );
}
