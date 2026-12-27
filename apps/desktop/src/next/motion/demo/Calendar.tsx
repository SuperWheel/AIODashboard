import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { ChevronLeft, ChevronRight, Heart } from "lucide-react";
import { addDays, formatShortDay, monthOf, weekdayIndex } from "../../model/day";
import { SnapCalendar, type CalendarView } from "../SnapCalendar";
import { SwapView } from "../SwapView";
import { SwipePager } from "../SwipePager";
import { CheckBox, RoundButton, TaskShell, TaskText } from "./bits";

const weekdays = [..."一二三四五六日"];
const loads = [2, 1, 2, 2, 1, 0, 2, 1, 2, 1, 1, 1, 0, 3, 1, 1, 2, 2, 1, 1, 3, 1, 3, 2, 2, 6, 5, 1, 1, 0, 3];
const colors = [0, 11, 23, 37, 54];
const today = "2026-12-26";
const special: Record<string, string> = { "2026-12-27": "在一起", "2026-12-31": "妈妈生日" };
const entries: Record<string, string[]> = {
  "2026-12-24": ["回导师邮件", "晨跑"],
  "2026-12-25": ["圣诞聚餐", "写周报"],
  [today]: ["评测结论", "财管习题", "预约体检", "改开题报告", "回导师邮件", "整理书桌", "去图书馆还书", "确认考试报名"],
  "2026-12-27": ["在一起", "导师开会", "开题报告", "打电话", "整理书桌"],
  "2026-12-28": ["组会"], "2026-12-29": ["交体检表"],
  "2026-12-31": ["妈妈生日", "年终复盘", "跨年聚餐"],
};
const details: Record<string, [string, string?]> = {
  导师开会: ["和导师开会", "15:00–16:00"], 开题报告: ["改完开题报告", "15:00 前"],
  打电话: ["给奶奶打电话", "晚上"], 财管习题: ["CPA 财管 · 第 6 章习题 30 道", "14:00 前"],
  评测结论: ["把评测结果整理成一页结论", "16:30"], 组会: ["课题组周会", "09:00–10:00"],
  跨年聚餐: ["跨年聚餐", "18:00–20:00"],
};
function tasks(day: string) {
  const pool = ["组会", "晨跑", "背单词", "读论文", "写周报", "买菜", "洗衣服", "健身", "财管习题"];
  const date = Number(day.slice(-2));
  return entries[day] ?? Array.from({ length: loads[date - 1] }, (_, i) =>
    pool[(weekdayIndex(day) + i + Math.floor(date / 8)) % pool.length]);
}

function monthData(day: string) {
  const month = monthOf(day);
  const first = month + "-01";
  const start = addDays(first, -weekdayIndex(first));
  const count = monthOf(addDays(start, 35)) === month ? 42 : 35;
  return {
    month, row: Math.floor((Number(day.slice(-2)) - 1 + weekdayIndex(first)) / 7),
    days: Array.from({ length: count }, (_, i) => addDays(start, i)),
  };
}

function shift(day: string, delta: number, weekly: boolean) {
  if (weekly) return addDays(day, delta * 7);
  const first = monthOf(day) + "-01";
  const target = monthOf(addDays(first, delta > 0 ? 31 : -1)) + "-01";
  const end = addDays(monthOf(addDays(target, 31)) + "-01", -1);
  const wanted = addDays(target, Number(day.slice(-2)) - 1);
  return wanted < end ? wanted : end;
}

function Grid({ date, full, weekly, select }: {
  date: string; full: boolean; weekly: boolean; select(day: string): void;
}) {
  const { month, days, row } = monthData(date);
  return (
    <div className={"nx-num mo-demo-days " + (full ? "" : "mo-demo-small")}
      style={full ? { gridTemplateRows: `repeat(${days.length / 7}, minmax(0,1fr))` }
        : { top: weekly ? `calc(var(--mo-demo-week) - ${row * 48}px)` : undefined }}>
      {days.map(day => {
        const items = tasks(day);
        const count = items.length;
        const color = colors[Math.min(4, count)];
        const dot = special[day] && (day.endsWith("31") ? "#c38420" : "#cd558d");
        const marked = count > 0 && day >= "2026-12-24";
        const selected = date === day;
        return (
          <button type="button" key={day} aria-label={formatShortDay(day) + "，" + count + " 件事"}
            aria-pressed={selected} onClick={() => select(day)}
            style={{ opacity: monthOf(day) === month ? undefined : 0.48 }}>
            <span className="mo-demo-day" data-today={day === today || undefined}
              style={{ background: !full && color ? `color-mix(in srgb, var(--ac) ${color}%,white)` : undefined }}>
              {Number(day.slice(-2))}
              {!full && marked && <span className="flex gap-[3px]">
                <i className="size-1 rounded-full bg-current" />
                {dot && <i className="size-[5px] rounded-full" style={{ background: selected ? "#f6b6d4" : dot }} />}
              </span>}
            </span>
            {full && items.slice(0, 3).map(item => {
              const timed = details[item]?.[1]?.includes("–");
              const ink = item === special[day] ? dot : day < today ? "#646b78" : "var(--aci)";
              return <span className="mo-demo-entry" key={item} style={{
                color: timed ? "white" : ink,
                background: timed ? "#1c806a" : `color-mix(in srgb,${ink} 12%,transparent)`,
              }}>{item}</span>;
            })}
            {full && count > 3 && <span className="w-full text-[10px] text-[var(--nx-ink-3)]">+{count - 3}</span>}
          </button>
        );
      })}
    </div>
  );
}

function DayList({ date, direction = 0 }: { date: string; direction?: 1 | -1 | 0 }) {
  const anchor = useRef<HTMLDivElement>(null);
  const [done, setDone] = useState<Record<string, boolean>>({});
  const items = tasks(date).filter(item => item !== special[date]);
  useLayoutEffect(() => { anchor.current!.parentElement!.scrollTop = 0; }, [date]);
  return (
    <div ref={anchor}>
      <SwapView swapKey={date} direction={direction} axis="x" className="nx-glass flex flex-col gap-2 rounded-[28px] p-[10px]">
        <div className="flex items-center gap-2 px-2 py-1.5 text-[19px] font-semibold">
          {formatShortDay(date)} 周{weekdays[weekdayIndex(date)]}
          <span className="nx-num rounded-full bg-black/5 px-2 py-0.5 text-xs">
            <b className="text-[var(--aci)]">{items.filter(item => done[date + item]).length}</b> / {items.length}
          </span>
        </div>
        {special[date] && <TaskShell>
          <span className="grid size-11 place-items-center text-[#cd558d]"><Heart size={18} fill="currentColor" /></span>
          <div className="flex-1">{special[date]}{date.endsWith("27") && " 3 周年"}
            <p className="text-xs text-[var(--nx-ink-3)]">{date.endsWith("27") ? "纪念日 · 2023 年 12 月 27 日起" : "生日 · 每年重复"}</p>
          </div>
          <b className="text-[13px] text-[#a24171]">{date.endsWith("27") ? "明天" : "5 天后"}</b>
        </TaskShell>}
        {items.map(item => {
          const id = date + item;
          const [title, time] = details[item] ?? [item];
          return <TaskShell key={id} className={done[id] ? "text-[var(--nx-ink-3)]" : ""}>
            <CheckBox checked={!!done[id]} aria-label={"完成" + title} onClick={() => setDone({ ...done, [id]: !done[id] })} />
            <TaskText title={title} time={time} />
          </TaskShell>;
        })}
        {!items.length && <p className="py-5 text-center text-sm text-[var(--nx-ink-3)]">这一天还没有安排</p>}
      </SwapView>
    </div>
  );
}

export default function Calendar() {
  const [date, setDate] = useState("2026-12-27");
  const [view, setView] = useState<CalendarView>("month");
  const [direction, setDirection] = useState<1 | -1>();
  const weekly = view === "week";
  const { month, row } = monthData(date);
  const prev = shift(date, -1, weekly);
  const next = shift(date, 1, weekly);
  const change = (v: CalendarView) => { setDirection(undefined); setView(v); };
  const select = (day: string) => {
    setDirection(day > date ? 1 : -1);
    setDate(day);
  };
  const pager = (full: boolean) => {
    const page = (day: string) => <Grid date={day} full={full} weekly={weekly}
      select={value => { select(value); if (full) change("month"); }} />;
    return <SwipePager className={full ? "mo-demo-large" : ""}
      pageKey={weekly ? addDays(date, -weekdayIndex(date)) : month}
      direction={direction} prev={page(prev)} current={page(date)} next={page(next)}
      onPrev={() => select(prev)} onNext={() => select(next)} />;
  };
  return (
    <div className="mo-demo-calendar flex h-full flex-col gap-[18px]"
      style={{ "--mo-demo-week": row * 48 + "px" } as CSSProperties}>
      <header className="flex shrink-0 items-center gap-2.5">
        <h1 className="nx-num flex-1 text-[32px] leading-none font-bold tracking-tight">{month.replace("-", "/")}</h1>
        <RoundButton aria-label={weekly ? "上一周" : "上个月"} onClick={() => select(prev)}><ChevronLeft size={20} /></RoundButton>
        <RoundButton aria-label={weekly ? "下一周" : "下个月"} onClick={() => select(next)}><ChevronRight size={20} /></RoundButton>
      </header>
      <SnapCalendar className="nx-glass" bodyClassName="nx-scroll" view={view} onViewChange={change} weekIndex={row}
        header={<div className="mo-demo-weekdays">{weekdays.map(name => <span key={name}>{name}</span>)}</div>}
        month={pager(false)} full={pager(true)}
        footer={<div className="flex h-6 items-center justify-between px-1.5 text-[11px] text-[var(--nx-ink-3)]">
          <span className="flex items-center gap-1">事少{colors.slice(1).map(c =>
            <i key={c} className="size-2.5 rounded-[3px]" style={{ background: `color-mix(in srgb,var(--ac) ${c}%,white)` }} />)}多</span>
          <span><b className="text-black">•</b> 还没做完　<b className="text-[#cd558d]">●</b> 特殊日</span>
        </div>}>
        <DayList date={date} direction={direction} />
      </SnapCalendar>
    </div>
  );
}
