import { useState } from "react";
import { Check, ChevronRight, Plus, X } from "lucide-react";
import { BottomSheet } from "../BottomSheet";
import { Collapse } from "../Collapse";
import { GlassCard, Glyph, Pill, RoundButton, TaskShell, TaskText } from "./bits";

const tags = ["学习", "工作", "生活", "健康"];
const colors = ["#4C97D8", "#C7772B", "#6A4FBE", "#C4588F"];
const choices = { 重复: ["不重复", "每天", "每周"], 提醒: ["不提醒", "开始时", "提前 15 分钟"], 地点: ["添加", "图书馆", "家"] };

/** 表单开关。例：<Toggle label="全天" active={allDay} toggle={toggle} /> */
function Toggle({ label, active, toggle }: { label: string; active: boolean; toggle(): void }) {
  return <button type="button" role="switch" aria-checked={active} onClick={toggle} className="mo-form-row w-full">
    {label}
    <span className="flex h-[30px] w-[50px] items-center rounded-full p-[3px]"
      style={{ background: active ? "var(--ac)" : "#dddfe6", justifyContent: active ? "end" : "start" }}>
      <span className="size-6 rounded-full bg-white shadow-md" />
    </span>
  </button>;
}

/** 展开日期与时间。例：<DateRow label="开始" allDay={false} /> */
function DateRow({ label, allDay }: { label: string; allDay: boolean }) {
  const [day, setDay] = useState(0);
  const [time, setTime] = useState("");
  const [expanded, set] = useState("");
  const toggle = (key: string) => set(key === expanded ? "" : key);
  return <>
    <div className="mo-form-row">
      <span className="flex-1">{label}</span>
      <button className="mo-value" aria-label={label + "日期"} aria-expanded={expanded === "date"}
        onClick={() => toggle("date")}>{day ? "12月" + day + "日" : "日期"}</button>
      {!allDay && <button className="mo-value" aria-label={label + "时间"} aria-expanded={expanded === "time"}
        onClick={() => toggle("time")}>{time || "时间"}</button>}
      {!!(day || time) && <button className="p-1" aria-label={"清空" + label}
        onClick={() => { setDay(0); setTime(""); set(""); }}><X size={16} /></button>}
    </div>
    <Collapse open={expanded === "date"}>
      <div className="nx-num border-y border-black/5 py-2 text-center font-semibold">2026/12
        <div className="mt-2 grid grid-cols-7 place-items-center gap-y-1 text-[15px] font-medium">
          {Array.from("一二三四五六日", d => <span key={d} className="text-xs text-[var(--nx-ink-3)]">{d}</span>)}
          <span />
          {Array.from({ length: 31 }, (_, i) => <button key={i} aria-pressed={day === i + 1}
            className="size-9 rounded-xl aria-pressed:bg-[var(--aci)] aria-pressed:text-white"
            onClick={() => setDay(i + 1)}>{i + 1}</button>)}
        </div>
      </div>
    </Collapse>
    <Collapse open={!allDay && expanded === "time"}>
      <div className="flex flex-wrap gap-2 py-2">
        {["上午", "下午", "晚上", "15:00", "16:00", "20:00"].map(t =>
          <Pill key={t} active={time === t} onClick={() => setTime(t)}>{t}</Pill>)}
      </div>
    </Collapse>
  </>;
}

/** 点击切换示例取值。例：<OptionRow name="提醒" /> */
function OptionRow({ name }: { name: keyof typeof choices }) {
  const [index, setIndex] = useState(0);
  const options = choices[name];
  return <button className="mo-form-row w-full" onClick={() => setIndex((index + 1) % options.length)}>
    {name}<span className="flex items-center gap-2 text-[15px] font-normal text-[var(--nx-ink-2)]">
      {options[index]}<ChevronRight size={16} /></span>
  </button>;
}

/** 新建面板演示。例：<Sheet /> */
export default function Sheet() {
  const [open, setOpen] = useState(false);
  const [auto, setAuto] = useState(false);
  const [keep, setKeep] = useState(false);
  const [allDay, setAllDay] = useState(false);
  const [title, setTitle] = useState("");
  const [tasks, setTasks] = useState(["和导师开会", "CPA 财管：第 6 章习题 30 道", "给妈妈回电话"]);
  const [subtasks, setSubtasks] = useState(0);
  const [tag, setTag] = useState("");
  const close = () => { if (!keep) setOpen(false); };
  const show = () => { setTitle(""); setSubtasks(0); setTag(""); setAllDay(false); setOpen(true); };

  return <div className="nx-scroll h-full space-y-[18px] overflow-auto px-[22px] pt-4">
    <header className="flex items-center justify-between">
      <h1 className="text-[32px] font-bold">待办</h1>
      <RoundButton aria-label="新建待办" onClick={show}><Glyph name="plus" /></RoundButton>
    </header>
    <GlassCard className="space-y-2">
      <h2 className="px-2 text-[19px] font-bold">今天</h2>
      {tasks.map((task, i) => <TaskShell key={i}>
        <span className="mx-[11px] size-[22px] rounded-[7px] border-2 border-[var(--nx-box)]" />
        <TaskText title={task} time={["15:00 – 16:00", "20:00", "晚上"][i]} tag={tags[(i + 1) % 4]} color={colors[(i + 1) % 4]} />
      </TaskShell>)}
    </GlassCard>
    <GlassCard>
      <Toggle label="高度随内容变化" active={auto} toggle={() => setAuto(!auto)} />
      <button className="nx-btn-primary h-12 w-full rounded-[20px] font-semibold" onClick={show}>新建待办</button>
    </GlassCard>
    <BottomSheet label="新建待办" open={open} onClose={close}
      className={"flex flex-col gap-3 overflow-hidden px-[14px] pt-2 " + (auto ? "max-h-[94%]" : "top-[54px]")}>
      <header className="shrink-0 touch-pan-x">
        <div className="mx-auto mb-[15px] h-[5px] w-9 rounded-full bg-black/15" />
        <div className="flex items-center justify-between">
          <button aria-label="关闭" onClick={close} className="grid size-11 place-items-center rounded-full bg-white"><X size={20} /></button>
          <h2 className="text-[18px] font-semibold">新建待办</h2>
          <button aria-label="保存" disabled={!title.trim()} className="grid size-11 place-items-center rounded-full bg-white text-[var(--aci)] disabled:text-[var(--nx-idle)]"
            onClick={() => { setTasks([...tasks, title]); setKeep(false); setOpen(false); }}><Check size={20} strokeWidth={3} /></button>
        </div>
      </header>
      <div className="nx-scroll mo-sheet-form min-h-0 space-y-3 overflow-y-auto overscroll-contain pb-7">
        <section>
          <div className="flex h-14 items-center gap-3 border-b border-black/5">
            <span className="size-[22px] rounded-[7px] border-2 border-[var(--nx-box)]" />
            <input className="min-w-0 flex-1 text-lg" aria-label="标题" placeholder="准备做什么" value={title} onChange={e => setTitle(e.target.value)} />
          </div>
          <input className="h-[52px] w-full text-[15px]" aria-label="备注" placeholder="备注" />
        </section>
        <section>
          <Toggle label="全天" active={allDay} toggle={() => setAllDay(!allDay)} />
          <DateRow label="开始" allDay={allDay} />
          <DateRow label="结束" allDay={allDay} />
        </section>
        <section><OptionRow name="重复" /><OptionRow name="提醒" /><OptionRow name="地点" /></section>
        <section>
          {Array.from({ length: subtasks }, (_, i) => <input className="h-[52px] w-full" key={i} placeholder={"子任务 " + (i + 1)} />)}
          <button className="flex h-[52px] w-full items-center gap-3 text-[var(--nx-ink-3)]" onClick={() => setSubtasks(subtasks + 1)}>
            <Plus size={18} />添加子任务</button>
        </section>
        <section>
          <div className="mo-form-row">标签
            <div className="nx-scroll flex min-w-0 gap-2 overflow-x-auto">
              {tags.map((t, i) => <button key={t} aria-pressed={tag === t} onClick={() => setTag(tag === t ? "" : t)}
                className="mo-value flex shrink-0 items-center gap-1"><span className="size-1.5 rounded-full" style={{ background: colors[i] }} />{t}</button>)}
            </div>
          </div>
          <Toggle label="保持打开" active={keep} toggle={() => setKeep(!keep)} />
        </section>
      </div>
    </BottomSheet>
  </div>;
}
