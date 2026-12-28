import { useState } from "react";
import { Cake, ChevronLeft, ChevronRight, Heart, Hourglass, House } from "lucide-react";
import "../../days/days.css";
import Heatmap from "../../home/Heatmap";
import type { HeatmapModel } from "../../model/types";
import { PageStack } from "../PageStack";
import { PullRow } from "../PullRow";
import { SortableGrid } from "../SortableGrid";
import { CheckBox, GlassCard, RoundButton, TaskShell, TaskText } from "./bits";

const days = [
  ["在一起", "明天", "3 周年", "12/27 周日", Heart, "#cb558b"],
  ["妈妈生日", "5", "天后", "12/31 周四", Cake, "#c38420"],
  ["开题答辩", "79", "天后", "3/15 周一", Hourglass, "#4999dc"],
  ["春节", "42", "天后", "2/6 周六", Hourglass, "#c38420"],
  ["爸爸生日", "43", "天后", "2/7 周日", Cake, "#087f61"],
  ["奶奶生日", "126", "天后", "5/1 周六", Cake, "#cb558b"],
  ["入职", "203", "天后 · 2 周年", "7/17 周六", Heart, "#616978"],
  ["CPA 考试", "245", "天后", "8/28 周六", Hourglass, "#6b52c5"],
] as const;
const heatmap: HeatmapModel = {
  total: 265, streak: 12,
  cells: Array.from({ length: 140 }, (_, i) => ({
    day: String(i), count: 2, isToday: i === 138, isFuture: i === 139,
    level: ([1, 2, 1, 0, 2, 4, 0, 3, 1, 2, 0, 1] as const)[(i * 7 + Math.floor(i / 9)) % 12],
  })),
};

function Day({ id, index, lifted, small, onClick, active }: {
  id: number; index: number; lifted?: boolean; small?: boolean; onClick(): void; active?: boolean;
}) {
  const [name, count, unit, date, Icon, color] = days[id];
  const fill = Icon === Heart ? "currentColor" : "none";
  return (
    <button type="button" data-press="card" aria-label={name + "，" + count + unit + "，" + date}
      onClick={onClick} aria-pressed={small ? undefined : !!active}
      className={"nx-glass relative flex flex-col justify-between overflow-hidden text-left " +
        (small ? "h-[83px] w-[158px] rounded-[22px] px-[13px] py-3" : "h-[132px] w-full rounded-[24px] px-[14px] py-[13px]")}
      style={{ background: lifted ? "white" : undefined, outline: active ? "2px solid var(--aci)" : undefined }}>
      {!small && <span className="absolute -right-1 -bottom-2 -rotate-12 opacity-[.12]" style={{ color }}>
        <Icon size={74} fill={fill} strokeWidth={2.6} />
      </span>}
      <span className="flex w-full items-center gap-2 text-[14px] leading-5 font-semibold whitespace-nowrap">
        <Icon size={18} color={color} fill={fill} style={{ color }} strokeWidth={2.6} />{name}
        {!small && index < 3 && <span className="nx-num ml-auto flex items-center gap-1 rounded-full bg-black/5 px-2 text-[11px] text-[var(--nx-ink-2)]">
          <House size={10} fill="currentColor" />{index + 1}
        </span>}
      </span>
      <span className="relative w-full">
        <span className="flex items-baseline gap-1 whitespace-nowrap">
          <strong className={"nx-num leading-none font-extrabold " +
            (small || id === 0 ? "text-[25px]" : "text-[33px]")}>{count}</strong>
          <span className="text-[12px] font-semibold text-[var(--nx-ink-2)]">{unit}</span>
          {small && <span className="nx-num ml-auto text-[12px] text-[var(--nx-ink-3)]">{date.split(" ")[0]}</span>}
        </span>
        {!small && <span className="nx-num mt-1.5 block text-[12px] leading-none text-[var(--nx-ink-3)]">{date}</span>}
      </span>
    </button>
  );
}

export default function SpecialDays() {
  const [all, setAll] = useState(false);
  const [ids, setIds] = useState(days.map((_, index) => index));
  const [hover, setHover] = useState<number>();
  const [selected, setSelected] = useState<number>();
  const [done, setDone] = useState([false, false, false]);
  const open = (id?: number) => { setSelected(id); setAll(true); };
  const close = () => { setAll(false); setHover(undefined); };
  const list = (
    <div className="nx-scroll h-full overflow-y-auto px-[22px] pt-3 pb-8">
      <RoundButton aria-label="返回总览" onClick={close}>
        <ChevronLeft size={22} strokeWidth={2.8} />
      </RoundButton>
      <h1 className="mt-[14px] text-[32px] leading-[1.1] font-bold">特殊日</h1>
      <p aria-live="polite" className="mx-0.5 mt-3 mb-[18px] text-[13px] leading-[1.4] text-[var(--nx-ink-3)]">
        {hover != null ? `松手放到第 ${hover + 1} 个${hover < 3 ? "，它会成为首页的第 " + (hover + 1) + " 张" : ""}。`
          : selected != null ? days[selected][0] + " · " + days[selected][3] + " · " + days[selected][1] + days[selected][2]
          : "前 3 张显示在首页。长按卡片可以拖动排序。"}
      </p>
      <SortableGrid ids={ids} onReorder={setIds} onHover={setHover}
        onLift={id => { if (id == null) setHover(undefined); else setSelected(undefined); }}
        renderItem={(id, state) => <Day {...state} id={id} active={id === selected}
          onClick={() => setSelected(id === selected ? undefined : id)} />} />
    </div>
  );
  const home = (
    <div className="nx-scroll flex h-full flex-col gap-[18px] overflow-x-hidden overflow-y-auto px-[22px] pt-3 pb-6 [&>*]:shrink-0">
      <header className="text-[15px] leading-[1.4] text-[var(--nx-ink-2)]">
        <p className="font-semibold">12月26日 · 星期六</p>
        <h1 className="nx-num my-1.5 text-[66px] leading-none font-bold tracking-[-2.5px] text-[var(--nx-ink)]">19:24</h1>
        <p>今天还剩 <b className="text-[var(--aci)]">{done.filter(x => !x).length}</b> 件事，已经做完 {4 + done.filter(Boolean).length} 件</p>
      </header>
      <Heatmap model={heatmap} />
      <div className="flex items-center justify-between text-[14px] font-semibold">
        特殊日
        <button type="button" className="flex h-8 items-center text-[var(--aci)]" onClick={() => open()}>
          全部<ChevronRight size={16} />
        </button>
      </div>
      <div className="mx-[-22px] mt-[-16px] mb-[-44px]">
        <PullRow onPullEnd={() => open()} aria-label="最近的特殊日">
          {ids.slice(0, 3).map((id, index) => <Day key={id} id={id} small index={index} onClick={() => open(id)} />)}
        </PullRow>
      </div>
      <GlassCard className="flex flex-col gap-2">
        <h2 className="flex items-center gap-2 px-2 py-1.5 text-[19px] font-semibold">
          今天<span className="nx-num rounded-full bg-black/5 px-2 py-0.5 text-xs">{4 + done.filter(Boolean).length} / 7</span>
        </h2>
        {["回复导师邮件，确认开题时间", "CPA 财管 · 第 6 章习题 30 道", "把评测结果整理成一页结论"].map((title, index) => (
          <TaskShell key={title} className={done[index] ? "text-[var(--nx-ink-3)]" : ""}>
            <CheckBox checked={done[index]} onClick={() => setDone(done.map((v, i) => i === index ? !v : v))} />
            <TaskText title={title} time={["延期 2 天", "14:00 前", "16:30"][index]} tag={index < 2 ? "学习" : "工作"} />
          </TaskShell>
        ))}
      </GlassCard>
    </div>
  );
  return <PageStack open={all} onBack={close} base={home} className="nx">{list}</PageStack>;
}
