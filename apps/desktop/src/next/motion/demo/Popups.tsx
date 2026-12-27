import { useRef, useState } from "react";
import { Cake, CalendarDays, CalendarRange, Check, Clock, Ellipsis, Heart, Hourglass, Image, Link, Pencil, Search, X } from "lucide-react";
import { useLongPress } from "../../home/useLongPress";
import { Popup } from "../Popup";
import type { Rect } from "../overlay";
import { GlassCard, Glyph, RoundButton, TaskShell, TaskText } from "./bits";

const days = Array.from("一二三四五六日");
const title = "CPA 财管：第 6 章习题 30 道";
const entries = ["把评测结果整理成一页结论", title, "预约周五的体检", "给妈妈回电话", "晨跑", "交房租", "整理错题本"];
const menus = {
  更多: [["搜索日程", Search], ["日期跳转", CalendarDays], ["日期推算", CalendarRange]],
  新建: [["生日", Cake], ["纪念日", Heart], ["倒数日", Hourglass]],
} as const;
const tags = [
  ["学习", "#4C97D8", 9, "背单词", "审计第 4 讲"],
  ["工作", "#C7772B", 5, "准备周会", "看需求稿"],
  ["健康", "#C4588F", 4, "晨跑", "游泳"],
  ["生活", "#6A4FBE", 3, "交房租", "买菜"],
  ["其他", "#B4BAC5", 3, "写日记", "整理桌面"],
] as const;

/** 逐格打开当天安排。例：<Calendar /> */
function Calendar() {
  const [cell, set] = useState<{ node: HTMLElement; label: string }>();
  return <GlassCard>
    <div className="grid grid-cols-7 gap-[5px] text-center">
      {days.map(day => <span key={day} className="text-[13px] text-[var(--nx-ink-3)]">{day}</span>)}
      {Array.from({ length: 35 }, (_, i) => {
        const date = i === 0 ? "11/30" : i > 31 ? "1/" + (i - 31) : "12/" + i;
        const label = date + " 周" + days[i % 7];
        return <button key={i} className="nx-num h-[42px] rounded-[13px] font-semibold" aria-label={label}
          style={{ color: i === 27 ? "white" : i > 31 || !i ? "var(--nx-ink-3)" : undefined,
            background: i === 27 ? "var(--aci)" : `var(--nx-heat-${(i * 7 % 11) % 3})` }}
          onClick={e => set({ node: e.currentTarget, label })}>{date.split("/")[1]}
          {[26, 27, 28, 29, 31].includes(i) && <span className="mx-auto block size-1 rounded-full bg-current" />}
        </button>;
      })}
    </div>
    <Popup open={!!cell} onClose={() => set(undefined)} label={cell?.label ?? "当天安排"} variant="dialog"
      anchor={cell?.node} halo={62} className="mo-small-glass flex flex-col overflow-hidden px-2 pt-1.5">
      <h2 className="nx-num flex min-h-11 items-center justify-between px-2 text-lg font-bold">
        {cell?.label}<small className="text-[var(--aci)]">5 / 7</small>
      </h2>
      <div className="nx-scroll min-h-0 space-y-1.5 overflow-y-auto overscroll-contain pb-2">
        {entries.map((item, i) =>
          <div key={item} className={"flex gap-2 rounded-xl bg-white p-2 text-sm ring-1 ring-black/5 " + (i > 1 ? "opacity-55" : "")}>
            <span className={"mt-0.5 flex size-[18px] shrink-0 rounded-md " + (i > 1 ? "bg-emerald-100 text-[var(--aci)]" : "border-2 border-gray-400")}>
              {i > 1 && <Check size={16} />}</span>
            <div className="min-w-0 flex-1"><p className="truncate">{item}</p>
              {i < 2 && <p className="nx-num text-xs text-[var(--nx-ink-3)]">{i ? "20:00" : "16:30"}</p>}
            </div>
          </div>)}
      </div>
    </Popup>
  </GlassCard>;
}

/** 带衬纸的纪念日贺卡。例：<Greeting /> */
function Greeting() {
  const [show, set] = useState(false);
  const [edit, editing] = useState(false);
  const [note, write] = useState("去吃第一次约会的那家店。");
  const close = () => { set(false); editing(false); };
  return <>
    <button className="nx-glass flex w-full items-center gap-3 rounded-[24px] px-5 py-4 text-left" data-press="card"
      onClick={() => set(true)}>
      <Heart fill="currentColor" className="text-[#c4588f]" />
      <span className="flex-1 font-semibold">在一起 · 3 周年</span><span className="text-sm text-[#93416b]">明天　查看贺卡</span>
    </button>
    <Popup open={show} label="在一起" variant="dialog" onClose={close}
      className="nx-scroll w-[calc(100%-52px)] overflow-y-auto rounded-[30px] bg-white shadow-2xl"
      liner={<div className="absolute inset-x-1 top-3 -bottom-[9px] rounded-[30px] border border-white/80 bg-[#edcde0] shadow-xl" />}>
      <div className="mo-greeting">
        <Heart className="absolute right-0 -bottom-7 -rotate-12 text-white/15" size={160} fill="currentColor" strokeWidth={0} />
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-2 rounded-full border border-white/50 bg-white/25 px-3 py-1 text-sm"><Heart size={13} fill="white" />纪念日</span>
          <button className="grid size-11 place-items-center rounded-full border border-white/50 bg-white/20" aria-label="关闭" onClick={close}><X size={20} /></button>
        </div>
        <div className="flex-1" />
        <p className="font-serif text-[23px]">在一起</p>
        <div className="font-serif text-2xl"><b className="nx-num text-[88px] leading-none">3</b> 周年</div>
        <p className="mt-1 text-sm">明天 · 12月27日 周日</p>
      </div>
      <div className="space-y-4 p-5">
        <div className="nx-num flex justify-between divide-x divide-black/10 text-sm font-bold">
          {[["开始于", "2023/12/27"], ["已经", "1095 天"], ["提醒", "当天 9:00"]].map(([key, value]) =>
            <div key={key} className="not-first:pl-3"><p className="text-xs font-normal text-[var(--nx-ink-3)]">{key}</p>{value}</div>)}
        </div>
        <div className="rounded-[18px] bg-[#faf0f5] px-4 py-3 font-serif">
          {edit ? <input aria-label="贺卡备注" value={note} onChange={e => write(e.target.value)} /> : <><b className="text-[#c4588f]">“　</b>{note}</>}
        </div>
        <button className="flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[#edf0f3]" onClick={() => editing(!edit)}>
          <Pencil size={14} />{edit ? "完成" : "编辑"}</button>
      </div>
    </Popup>
  </>;
}

/** 长按查看详情，点击垃圾桶确认删除。例：<Task /> */
function Task() {
  const [dialog, set] = useState<"detail" | "delete">();
  const [deleted, remove] = useState(false);
  const [note, write] = useState("做完对一遍答案，错题抄到错题本，重点看资本成本那几道。");
  const [edit, editing] = useState(false);
  const card = useRef<HTMLButtonElement>(null);
  const open = () => set("detail");
  const close = () => { set(undefined); editing(false); };
  const press = useLongPress(open);
  return <GlassCard>
    {deleted ? <button className="h-11 w-full text-[var(--aci)]" onClick={() => remove(false)}>已删除 · 撤销</button> :
      <TaskShell>
        <button ref={card} className="flex min-w-0 flex-1 items-center text-left select-none [-webkit-touch-callout:none]"
          data-press="row" {...press} onClick={open}>
          <span className="mx-[11px] size-[22px] rounded-[7px] border-2 border-[var(--nx-box)]" />
          <TaskText title={title} time="20:00" tag="学习"><span className="self-center text-[var(--nx-ink-3)]">长按查看详情</span></TaskText>
        </button>
        <button aria-label="删除待办" className="grid size-11 place-items-center rounded-full bg-[#c64f3f] text-white"
          onClick={() => set("delete")}><Glyph name="trash" /></button>
      </TaskShell>}
    <Popup open={dialog === "delete"} label="删除这条待办" variant="dialog" role="alertdialog" onClose={close}
      scrim="mo-sheet-scrim" className="nx-soft-glass w-[calc(100%-60px)] space-y-4 rounded-[28px] px-4 pt-6 pb-4 text-center font-semibold">
      <span className="mx-auto grid size-12 place-items-center rounded-full bg-[#f9ebe9] text-[#b23a22]"><Glyph name="trash" /></span>
      <h2 className="text-[19px]">删除这条待办？</h2>
      <div className="grid grid-cols-2 gap-2.5">
        <button className="h-12 rounded-full bg-white shadow-md" onClick={close}>取消</button>
        <button className="rounded-full bg-[#c64f3f] text-white shadow-md" onClick={() => { remove(true); close(); }}>删除</button>
      </div>
    </Popup>
    <Popup open={dialog === "detail"} label="任务详情" variant="dialog" onClose={close} anchor={card}
      className="nx-soft-glass nx-scroll w-[calc(100%-32px)] space-y-4 overflow-y-auto rounded-[28px] px-4 pt-3 pb-[18px]">
      <div className="flex justify-between">
        <button className="nx-btn-primary flex h-11 items-center gap-2 rounded-full px-4" onClick={() => editing(!edit)}>
          <Pencil size={15} />{edit ? "完成" : "编辑"}</button>
        <button className="nx-btn-quiet grid size-11 place-items-center rounded-full" aria-label="关闭" onClick={close}><X size={18} /></button>
      </div>
      <h2 className="flex items-center gap-3 text-[20px] font-semibold"><span className="size-6 rounded-lg border-2 border-[var(--nx-box)]" />{title}</h2>
      <div className="flex gap-2 text-sm"><span className="nx-soft-chip flex items-center gap-1 rounded-full px-3 py-1.5"><Clock size={14} />今天 20:00</span>
        <span className="nx-soft-chip rounded-full px-3 py-1.5"><span className="mr-1 inline-block size-2 rounded-full bg-[#4c97d8]" /> 学习</span></div>
      {edit ? <textarea aria-label="任务备注" className="w-full" value={note} onChange={e => write(e.target.value)} /> :
        <p className="text-[15px] leading-6 text-[var(--nx-ink-body)]">{note}</p>}
      <p className="text-[13px] text-[var(--nx-ink-3)]">链接 1</p>
      <div className="nx-soft-chip flex items-center gap-3 rounded-[18px] p-3 text-[15px]"><Link size={18} />第 6 章 资本成本 · 习题讲解</div>
      <p className="text-[13px] text-[var(--nx-ink-3)]">图片 2</p>
      <div className="grid grid-cols-2 gap-2 text-xs text-[var(--nx-ink-3)]">
        {["习题 第 42 页", "错题本 12月20日"].map(name => <div key={name}>
          <span className="mb-1 grid h-[116px] place-items-center rounded-2xl bg-[#d1e6e3] text-[#57998e]"><Image size={22} /></span>{name}</div>)}
      </div>
      <p className="text-[13px] text-[var(--nx-ink-3)]">创建于 12月24日</p>
    </Popup>
  </GlassCard>;
}

const totals = [5, 3, 4, 6, 2, 4, 0];
const periods = ["早上", "上午", "下午", "晚上"];
const slices = [
  "M64 64V1A63 63 0 0 1 108.55 108.55Z", "M64 64L108.55 108.55A63 63 0 0 1 32.5 118.56Z",
  "M64 64L32.5 118.56A63 63 0 0 1 1 64Z", "M64 64H1A63 63 0 0 1 19.45 19.45Z",
  "M64 64L19.45 19.45A63 63 0 0 1 64 1Z",
];

/** 折线、热力格与扇形的提示。例：<Stats /> */
function Stats() {
  const [tip, show] = useState<{ node: HTMLElement | Rect; text: string; count: number; rows: string[] }>();
  const point = (node: HTMLElement, i: number) => show({ node, text: "周" + days[i] + " · 12/" + (21 + i),
    count: totals[i], rows: [totals[i] ? "按时 " + (totals[i] - 1) + " 件 · 顺延 1 件" : "暂无记录"] });
  const pie = (i: number, node: HTMLElement | Rect) => {
    const [text, , count, a, b] = tags[i];
    show({ node, text, count, rows: [a, b, "还有 " + (count - 2) + " 件"] });
  };

  return <>
    <GlassCard>
      <h2 className="mx-2 mt-1 flex justify-between font-bold">每天完成
        <span className="text-sm font-normal text-[var(--nx-ink-3)]">按住滑动查看</span></h2>
      <div className="relative mx-2 mt-3 flex h-32 touch-none select-none"
        onPointerDown={e => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          const button = (e.target as HTMLElement).closest("button");
          if (button) point(button, Number(button.value));
        }}
        onPointerMove={e => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
          const button = document.elementFromPoint(e.clientX, e.clientY)?.closest("button");
          if (button && e.currentTarget.contains(button)) point(button, Number(button.value));
        }}>
        <svg viewBox="0 0 308 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-[100px] w-full">
          <defs><linearGradient id="mo-area" x1="0" x2="0" y1="0" y2="1">
            <stop stopColor="#059669" stopOpacity=".25" /><stop offset="1" stopColor="#059669" stopOpacity="0" /></linearGradient></defs>
          <path d="M0 10H308M0 40H308M0 70H308M0 99H308" stroke="#14182112" />
          <path d="M22 25C42 40 44 55 66 55S96 48 110 40S141 10 154 10S182 70 198 70S226 46 242 40V100H22Z" fill="url(#mo-area)" />
          <path d="M22 25C42 40 44 55 66 55S96 48 110 40S141 10 154 10S182 70 198 70S226 46 242 40" stroke="#059669" strokeWidth="2" fill="none" />
        </svg>
        {days.map((day, i) => <button className="relative flex flex-1 items-end justify-center text-xs" key={day} value={i}
          aria-label={"周" + day + "完成"} data-press="none" onClick={e => { if (e.detail === 0) point(e.currentTarget, i); }}>
          {tip?.node instanceof HTMLElement && tip.node.ariaLabel === "周" + day + "完成" &&
            <span className="absolute bottom-7 border-l border-dashed border-[var(--ac)]" style={{ height: totals[i] * 15 }}>
              <span className="absolute -top-1.5 -left-1.5 size-3 rounded-full border-2 border-white bg-[var(--aci)]" /></span>}
          {day}</button>)}
      </div>
    </GlassCard>
    <GlassCard>
      <h2 className="mx-2 mt-1 mb-3 font-bold">完成时间</h2>
      {periods.map((period, row) => <div key={period} className="mx-1 mb-[5px] flex items-center gap-[5px] text-xs text-[var(--nx-ink-3)]">
        <span className="w-8">{period}</span>
        {days.map((day, i) => {
          const count = Math.floor(totals[i] / 4) + Number((row + i) % 4 < totals[i] % 4);
          return <button key={day} aria-label={"周" + day + period} className="h-[30px] flex-1 rounded-lg"
            style={{ background: `var(--nx-heat-${count})` }} onClick={e => show({
              node: e.currentTarget, text: "周" + day + " · " + period, count,
              rows: count ? ["背单词", "写日记"].slice(0, count) : ["暂无记录"],
            })} />;
        })}
      </div>)}
    </GlassCard>
    <GlassCard>
      <h2 className="mx-2 mt-1 mb-2 font-bold">标签分布</h2>
      <div className="mx-2 mb-2 flex items-center gap-5">
        <svg viewBox="0 0 128 128" className="size-32" aria-hidden="true">
          {slices.map((d, i) => <path key={i} d={d} fill={tags[i][1]} stroke="white" strokeWidth={2} className="cursor-pointer"
            onClick={e => pie(i, e.currentTarget.getBoundingClientRect())} />)}
        </svg>
        <div className="flex-1">{tags.map(([text, color, count], i) =>
          <button key={text} className="flex h-7 w-full items-center gap-2 text-sm" onClick={e => pie(i, e.currentTarget)}>
            <span className="size-2.5 rounded-full" style={{ background: color }} />{text}
            <b className="nx-num ml-auto">{Math.round(count / 24 * 100)}%</b>
          </button>)}</div>
      </div>
    </GlassCard>
    <Popup variant="tip" label="完成统计" open={!!tip} anchor={tip?.node} onClose={() => show(undefined)}
      className="mo-small-glass w-[176px] space-y-1 rounded-[16px] px-3 py-2 text-xs text-[var(--nx-ink-2)]">
      <b className="flex justify-between text-sm text-[var(--nx-ink)]">{tip?.text}<span className="text-[var(--aci)]">{tip?.count} 件</span></b>
      {tip?.rows.map(row => <p key={row}>{row}</p>)}
    </Popup>
  </>;
}

/** 弹层演示。例：<Popups /> */
export default function Popups() {
  const [menu, setMenu] = useState<{ node: HTMLElement; name: keyof typeof menus }>();
  const [selection, setSelection] = useState("");
  return <div className="nx-scroll h-full space-y-[18px] overflow-y-auto px-[22px] pt-3 pb-8">
    <header className="flex items-center gap-2.5">
      <h1 className="nx-num flex-1 text-[32px] font-bold">2026/12</h1>
      <RoundButton aria-label="新建" onClick={e => setMenu({ node: e.currentTarget, name: "新建" })}><Glyph name="plus" /></RoundButton>
      <RoundButton aria-label="更多" onClick={e => setMenu({ node: e.currentTarget, name: "更多" })}><Ellipsis size={20} /></RoundButton>
    </header>
    <Popup label={menu?.name ?? "菜单"} open={!!menu} anchor={menu?.node} variant="menu" onClose={() => setMenu(undefined)}
      className="mo-small-glass w-[190px] divide-y divide-black/5 rounded-[20px] px-1.5 py-1">
      {menu && menus[menu.name].map(([name, Icon]) => <button key={name} role="menuitem"
        className="flex h-[50px] w-full items-center gap-3 px-3"
        onClick={() => { setSelection(name); setMenu(undefined); }}><Icon size={18} />{name}</button>)}
    </Popup>
    {selection && <button className="flex w-full items-center justify-between rounded-xl bg-white/70 p-2 text-sm"
      onClick={() => setSelection("")}>已选择「{selection}」<X size={16} /></button>}
    <Calendar />
    <Greeting />
    <Task />
    <Stats />
  </div>;
}
