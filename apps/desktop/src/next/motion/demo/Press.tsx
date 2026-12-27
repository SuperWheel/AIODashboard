import { useState } from "react";
import BottomNav from "../../shell/BottomNav";
import type { PageKey } from "../../shell/pages";
import { Pressable } from "../Pressable";
import { CheckBox, GlassCard, Glyph, Pill, RoundButton, TaskShell, TaskText } from "./bits";

const tasks = [
  { title: "把评测结果整理成一页结论", time: "16:30", tag: "工作", color: "#C7772B" },
  { title: "CPA 财管：第 6 章习题 30 道", time: "20:00", tag: "学习", color: "#4999DC" },
  { title: "给妈妈回电话", time: "21:00", tag: "生活", color: "#7259BF" },
];

export default function Press() {
  const [page, setPage] = useState<PageKey>("todo");
  const [filter, setFilter] = useState("全部");
  const [done, setDone] = useState<string[]>([]);
  const [expanded, setExpanded] = useState(true);
  const [selected, setSelected] = useState("");
  const [extra, setExtra] = useState(false);
  const all = extra ? [...tasks, { title: "整理会议纪要", time: "17:00", tag: "工作", color: "#C7772B" }] : tasks;

  return (
    <>
      <div className="nx-scroll absolute inset-0 flex flex-col gap-[18px] overflow-y-auto px-[22px] pt-4 pb-[110px]">
        <header className="flex items-center gap-[10px]">
          <h1 className="flex-1 text-[32px] leading-[1.1] font-bold tracking-[-0.3px]">待办</h1>
          <RoundButton aria-label="移除示例" onClick={() => setExtra(false)}><Glyph name="trash" /></RoundButton>
          <RoundButton aria-label="添加示例" onClick={() => { setFilter("全部"); setExtra(true); setExpanded(true); }}>
            <Glyph name="plus" />
          </RoundButton>
        </header>

        <div className="nx-scroll flex shrink-0 gap-2 overflow-x-auto py-[3px]">
          {["全部", "学习", "工作", "生活"].map(tag => (
            <Pill key={tag} active={filter === tag} onClick={() => setFilter(tag)}>
              {tag !== "全部" && <span className="size-2 rounded-full" style={{ background: tasks.find(t => t.tag === tag)?.color }} />}
              {tag}
              <span className="nx-num text-[13px] opacity-75">{all.filter(t => tag === "全部" || t.tag === tag).length}</span>
            </Pill>
          ))}
        </div>

        <GlassCard className="flex flex-col gap-2">
          <Pressable press="row" className="flex h-9 items-center gap-2 px-2 text-[19px] font-bold"
            aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            今天
            <span className="nx-num rounded-full bg-black/5 px-2 text-[12px] leading-[22px]">
              <span className="text-[var(--aci)]">{all.filter(t => done.includes(t.title)).length}</span> / {all.length}
            </span>
            <span className="ml-auto text-[var(--nx-ink-3)]" style={{ rotate: expanded ? "0deg" : "-90deg" }}>
              <Glyph name="chevron" size={18} />
            </span>
          </Pressable>
          {expanded && all.filter(t => filter === "全部" || filter === t.tag).map(task => {
            const { title } = task;
            const checked = done.includes(title);
            return (
              <TaskShell key={title} data-press="row" className="cursor-pointer"
                onClick={() => setSelected(selected === title ? "" : title)}
                style={{ color: checked ? "var(--nx-ink-done)" : undefined,
                  outline: selected === title ? "2px solid var(--ac)" : undefined }}>
                <CheckBox checked={checked} aria-label={"完成" + title} onClick={event => {
                  event.stopPropagation();
                  setDone(checked ? done.filter(t => t !== title) : [...done, title]);
                }} />
                <TaskText {...task} />
              </TaskShell>
            );
          })}
        </GlassCard>

        <Pressable as="div" press="card" className="nx-glass cursor-pointer rounded-[28px] px-5 py-4">
          <h2 className="text-[19px] font-bold">按压反馈</h2>
          <p className="mt-1 text-sm leading-6 text-[var(--nx-ink-2)]">按住玻璃卡片，或轻点上方任务和勾选框，比较它们各自的反馈。</p>
        </Pressable>

        <div className="relative h-[38px] shrink-0">
          <Pill active className="absolute left-1/2" style={{ transform: "translateX(-50%)", transformOrigin: "left center" }}>
            居中胶囊
          </Pill>
        </div>
        <Pill data-press="none" className="self-center">无按压反馈</Pill>
      </div>
      <BottomNav page={page} onNavigate={setPage} />
    </>
  );
}
