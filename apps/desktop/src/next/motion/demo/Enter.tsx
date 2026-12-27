import { useState } from "react";
import { EnterStagger, resetEnter, StaggerCells } from "../Stagger";
import { SwapView } from "../SwapView";
import { CheckBox, GlassCard, Pill, TaskShell, TaskText } from "./bits";

const tasks = [
  ["回复导师邮件，确认开题时间", "09:30", "学习", "#4C97D8"],
  ["整理本周的评测结果", "16:30", "工作", "#C7772B"],
  ["财管第 6 章习题 30 道", "20:00", "学习", "#4C97D8"],
  ["和导师开会", "15:00–16:00", "学习", "#4C97D8"],
  ["给奶奶打电话", "晚上", "生活", "#6A4FBE"],
  ["晨跑 3 公里", "07:00", "健康", "#C4588F"],
  ["整理书桌", "晚上", "生活", "#6A4FBE"],
  ["预约周五的体检", "12:00", "健康", "#C4588F"],
  ["整理课堂笔记", "21:00", "学习", "#4C97D8"],
];

export function TaskRows({ ids, day }: { ids: number[]; day?: number }) {
  const [done, setDone] = useState<number[]>([]);
  return (
    <div className="flex flex-col gap-2">
      {day && <h2 className="flex items-center gap-2 px-2 py-1 text-[19px] font-bold">
        12月{day}日 周{"一二三四五六日"[day - 21]}
        <span className="nx-num rounded-full bg-black/5 px-2 py-1 text-xs">
          <span className="text-[var(--aci)]">{done.length}</span> / {ids.length}
        </span>
      </h2>}
      {ids.map(id => {
        const [title, time, tag, color] = tasks[id];
        const checked = done.includes(id);
        return (
          <TaskShell key={id} className={checked ? "opacity-50" : ""}>
            <CheckBox aria-label={title} checked={checked}
              onClick={() => setDone(checked ? done.filter(n => n !== id) : [...done, id])} />
            <TaskText title={title} time={time} tag={tag} color={color} />
          </TaskShell>
        );
      })}
    </div>
  );
}

const lists = [[5, 3], [2], [0, 4, 6], [8, 1], [7], [0, 1, 2], [5, 3, 4, 6]];
export function Week() {
  const [{ index, direction }, setDay] = useState<{ index: number; direction: -1 | 1 }>({ index: 5, direction: 1 });
  return (
    <>
      <GlassCard className="grid grid-cols-7 justify-items-center gap-y-1.5">
        {Array.from("一二三四五六日", day => (
          <span className="text-xs text-[var(--nx-ink-3)]" key={day}>{day}</span>
        ))}
        {lists.map((items, i) => (
          <button key={i} type="button" aria-pressed={index === i} aria-label={"12月" + (21 + i) + "日"}
            onClick={() => setDay({ index: i, direction: i > index ? 1 : -1 })}
            className={"nx-num size-[38px] rounded-[12px] text-[15px] font-bold " +
              (index === i ? "nx-btn-primary " : "") +
              (i === 5 ? "outline-2 outline-offset-2 outline-[var(--aci)]" : "")}
            style={index === i ? undefined : { background: "var(--nx-heat-" + items.length + ")" }}>
            {21 + i}
          </button>
        ))}
      </GlassCard>
      <SwapView swapKey={index} direction={direction} axis="x" className="nx-glass rounded-[28px] p-[10px]">
        <TaskRows ids={lists[index]} day={21 + index} />
      </SwapView>
    </>
  );
}

const heat = Array.from({ length: 140 }, (_, i) => {
  const level = Math.floor(5 * Math.pow(Math.abs(Math.sin(i * 73 + i * i)), 3));
  return <span key={i} className="size-[13px] rounded-[4px]" style={{ background: "var(--nx-heat-" + level + ")" }} />;
});

const demoId = "mo-demo-enter";
export default function Enter() {
  const [replay, setReplay] = useState(0);
  const [wave, setWave] = useState(0);
  return (
    <div className="nx-scroll h-full overflow-y-auto px-[22px] pt-5 pb-8">
      <header className="mb-[18px] flex items-center justify-between">
        <h1 className="text-[32px] font-bold">进场</h1>
        <Pill active onClick={() => { resetEnter(demoId); setReplay(replay + 1); }}>重播进场</Pill>
      </header>
      <EnterStagger key={replay} id={demoId} className="flex flex-col gap-[18px]">
        <div className="flex items-center justify-between">
          <h2 className="text-[18px] font-bold">过去 20 周</h2>
          <Pill onClick={() => setWave(wave + 1)}>重播热力图</Pill>
        </div>
        <StaggerCells playKey={wave} order="diagonal" columns={20} inView
          role="img" aria-label="过去二十周的完成情况"
          className="grid grid-cols-[repeat(20,13px)] justify-between gap-y-[4.5px]">
          {heat}
        </StaggerCells>
        <Week />
        <p className="text-center text-[13px] text-[var(--nx-ink-3)]">点选日期，查看当天的安排</p>
      </EnterStagger>
    </div>
  );
}
