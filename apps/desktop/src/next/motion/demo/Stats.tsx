import { Fragment, useId, useState, type ReactNode } from "react";
import { AreaFade, ChartCursor, ChartReveal, DrawPath, useChartScrub } from "../ChartReveal";
import { CountUp } from "../CountUp";
import { GlideThumb } from "../GlideThumb";
import { PieReveal, PieSlice } from "../PieMotion";
import { SwitchKnob } from "../SwitchKnob";
import { smoothLine } from "../stats";
import { GlassCard } from "./bits";

const ranges = ["周", "月", "年"];
const periods = [
  ["最近一周", "本周", "上周", "12/7–13", "11/30–12/6", "11/23–29"],
  ["最近一月", "本月", "上月", "10月", "9月", "8月", "7月"],
  ["最近一年", "今年", "去年", "2024年", "2023年", "2022年"],
];
const series = [
  [5, 3, 4, 6, 2, 4],
  [3, 2, 4, 3, 1, 0, 5, 3, 4, 2, 3, 2, 1, 6, 3, 2, 4, 5, 1, 2, 5, 3, 4, 6, 2, 4],
  [52, 41, 63, 70, 58, 66, 49, 74, 81, 77, 72, 80],
];
const week = ["一", "二", "三", "四", "五", "六", "日"];
const heat = [[1, 0, 1, 1, 0, 1], [2, 1, 1, 2, 0, 2], [1, 1, 0, 2, 1, 1], [1, 1, 2, 1, 1, 0]];
const tags = ["学习", "工作", "健康", "生活", "阅读", "家务", "其他"];
const colors = ["#4C97D8", "#C7772B", "#C4588F", "#6A4FBE", "#A3912C", "#109E94", "#B4BAC5"];
const counts = [[8, 5, 4, 3, 1, 1, 2], [30, 18, 12, 10, 3, 1, 6], [290, 196, 112, 98, 22, 10, 55]];
const decimal = (n: number) => n.toFixed(1);

function Card({ title, note, children }: { title: string; note: ReactNode; children: ReactNode }) {
  return (
    <GlassCard className="flex flex-col gap-[14px]" style={{ padding: 16 }}>
      <div className="flex items-baseline justify-between gap-2 leading-[1.2]">
        <h2 className="text-[17px] font-bold">{title}</h2>
        <span className="text-[13px] text-[var(--nx-ink-3)]">{note}</span>
      </div>
      {children}
    </GlassCard>
  );
}

type ExampleProps = { range: number; playKey: string; total: number };

function Trend({ range, playKey, total, values, today }: ExampleProps & { values: number[]; today: boolean }) {
  const id = "mo-area-" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const [index, onIndex] = useState<number | null>(null);
  const unit = range === 2 ? "月" : "日";
  const step = range === 2 ? 30 : 2;
  const scale = (n: number) => 128 - n * 110 / (3 * step);
  const x = (i: number) => 36 + i * 256 / [6, 30, 11][range];
  const points = values.map((n, i) => ({ x: x(i), y: scale(n) }));
  const last = points[points.length - 1];
  const d = smoothLine(points);
  const cursor = index === null ? undefined : points[index];
  const scrub = useChartScrub({ points, onIndex });
  const average = total / values.length;
  const label = (i: number) => range === 0 ? "周" + week[i] : i + 1 + unit;
  const ticks = range === 1 ? [0, 5, 10, 15, 20, 25, 30] :
    Array.from({ length: range === 0 ? 7 : 12 }, (_, i) => i);

  return (
    <Card title={`每${unit}完成`} note={<>{unit}均 <CountUp className="nx-num" value={average}
      format={range === 2 ? n => String(Math.round(n)) : decimal} playKey={playKey} /> 件</>}>
      <div className="relative" {...scrub}>
        <svg role="img" aria-label={values.map((v, i) => label(i) + "完成" + v + "件").join("，")}
          viewBox="0 0 312 150" className="nx-num block w-full overflow-visible text-[10px]">
          <defs>
            <linearGradient id={id} x2="0" y2="1">
              <stop stopColor="var(--ac)" stopOpacity={0.26} />
              <stop offset="1" stopColor="var(--ac)" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          {[0, step, step * 2, step * 3].map(n => (
            <g key={n}>
              <line x1={26} x2={302} y1={scale(n)} y2={scale(n)} stroke="var(--nx-ink)" strokeOpacity={n ? 0.07 : 0.16} />
              <text x={19} y={scale(n) + 3.5} textAnchor="end" fill="var(--nx-ink-3)">{n}</text>
            </g>
          ))}
          {ticks.map(i => {
            const current = today && i === values.length - 1;
            return <text key={i} x={x(i)} y={145} textAnchor="middle" fontWeight={current ? 700 : 400}
              fill={current ? "var(--aci)" : "var(--nx-ink-3)"}>{range === 0 ? current ? "今天" : week[i] : i + 1}</text>;
          })}
          {range === 1 && <line x1={26} x2={302} y1={scale(average)} y2={scale(average)}
            stroke="var(--nx-idle)" strokeDasharray="4 4" />}
          <ChartReveal x={26} width={276} height={130} playKey={playKey}>
            <AreaFade playKey={playKey}>
              <path d={`${d} L${last.x} 128 L36 128 Z`} fill={`url(#${id})`} />
            </AreaFade>
            <path d={d} stroke="var(--ac)" strokeWidth={2} fill="none" strokeLinecap="round" />
          </ChartReveal>
          <ChartCursor active={!!cursor} x={cursor?.x ?? 0} y={cursor?.y ?? 0} top={12} bottom={128} />
        </svg>
        {index !== null && cursor && (
          <div className="mo-stats-tip" style={{ left: `clamp(76px, ${cursor.x / 312 * 100}%, 100% - 76px)`,
            bottom: (1 - cursor.y / 150) * 100 + "%" }}>
            <strong>{label(index)}</strong><b className="nx-num text-[var(--aci)]">完成 {values[index]} 件</b>
          </div>
        )}
      </div>
    </Card>
  );
}

function Heat({ shift, today }: { shift: number; today: boolean }) {
  return (
    <Card title="完成时间" note="上午最多">
      <div className="grid grid-cols-[34px_repeat(7,minmax(0,1fr))] items-center gap-[5px] text-xs leading-none text-[var(--nx-ink-3)]">
        {["早上", "上午", "下午", "晚上"].map((time, i) => (
          <Fragment key={time}>
            <span>{time}</span>
            {week.map((day, j) => {
              const n = heat[i][(j + shift) % 6];
              return j === 6 ? <span key={day} className="h-[30px] rounded-[9px] border border-dashed border-black/15" /> :
                <span key={day} aria-label={`周${day}${time}完成${n}件`} role="img"
                  className="h-[30px] rounded-[9px]" style={{ background: ["#1418210d", "#c5e7dd", "#7ac7b0"][n] }} />;
            })}
          </Fragment>
        ))}
        <span />
        {week.map((day, i) => <span key={day} className="pt-0.5 text-center">
          {today && i === 5 ? <b className="text-[var(--aci)]">今天</b> : day}
        </span>)}
      </div>
      <div className="flex items-center justify-end gap-1 text-xs leading-none text-[var(--nx-ink-3)]">
        少{[10, 23, 38, 53].map(n => <span key={n} className="size-[10px] rounded-[4px]"
          style={{ background: `color-mix(in srgb, var(--ac) ${n}%, white)` }} />)}多
      </div>
    </Card>
  );
}

function Distribution({ range, total, playKey }: ExampleProps) {
  const [active, setActive] = useState<number | null>(null);
  const parts = counts[range];
  const angle = (index: number) => parts.slice(0, index).reduce((a, b) => a + b, 0) * 360 / total;
  const select = (i: number) => setActive(current => current === i ? null : i);
  return (
    <Card title="标签分布" note={active === null ? "学习最多" : `${tags[active]} · ${parts[active]} 件`}>
      <div className="flex items-center gap-6">
        <svg width={132} height={132} viewBox="0 0 132 132" className="shrink-0 overflow-visible" aria-label="按标签查看件数">
          <PieReveal size={132} playKey={playKey} inView>
            {tags.map((label, i) => (
              <PieSlice key={label} label={`${label} ${parts[i]} 件`} startAngle={angle(i)} endAngle={angle(i + 1)}
                radius={63} cx={66} cy={66} active={active === i} fill={colors[i]} onSelect={() => select(i)} />
            ))}
          </PieReveal>
        </svg>
        <div className="flex flex-1 flex-col">
          {[0, 1, 2, 3, 6].map(i => (
            <button key={i} type="button" aria-pressed={i === active} onClick={() => select(i)}
              className="flex h-7 items-center gap-2 text-[14px] aria-pressed:font-bold">
              <span className="size-2.5 rounded-full" style={{ background: colors[i] }} />{tags[i]}
              <b className="nx-num ml-auto">{Math.round(parts[i] / total * 100)}<small className="ml-px">%</small></b>
            </button>
          ))}
        </div>
      </div>
    </Card>
  );
}

function Bars({ playKey }: { playKey: string }) {
  return (
    <Card title="一周里哪天完成得多" note="周一最多">
      <svg viewBox="0 0 312 124" className="nx-num w-full text-[11px]">
        {[5.3, 3, 3, 4, 3.2, 2, 1].map((n, i) => {
          const x = 22 + i * 44, y = 100 - n * 15;
          return (
            <g key={i} textAnchor="middle">
              <text x={x} y={y - 6} fontWeight="700">{decimal(n)}</text>
              <DrawPath d={`M${x} 100 V${y}`} strokeWidth={24} strokeLinecap="butt"
                stroke={i === 0 ? "#1c7e68" : "#7ac7b0"} playKey={playKey} inView />
              <text x={x} y={118} fill="var(--nx-ink-3)">{week[i]}</text>
            </g>
          );
        })}
      </svg>
    </Card>
  );
}

/** 统计动效演示，例如 <Stats />。 */
export default function Stats() {
  const [range, setRange] = useState(0);
  const [period, setPeriod] = useState(1);
  const [replay, setReplay] = useState(0);
  const [allDay, setAllDay] = useState(false);
  const playKey = `${range}-${period}-${replay}`;
  const data = series[range];
  const shift = period === 0 ? data.length - 1 : period - 1;
  const values = data.slice(shift).concat(data.slice(0, shift));
  const total = values.reduce((a, b) => a + b, 0);
  const metrics = [
    ["完成", range === 2 ? "活跃" : "按时", ["剩余", "连续", "最长连续"][range]],
    ["件", range === 2 ? "天" : "%", range === 0 ? "件" : "天"],
  ];
  return (
    <div className="nx-scroll mo-stats">
      <header className="flex min-h-[46px] items-center justify-between">
        <h1 className="text-[32px] leading-[1.1] font-bold tracking-[-0.3px]">统计</h1>
        <button type="button" className="nx-glass h-9 rounded-full px-4 text-sm font-semibold text-[var(--aci)]"
          onClick={() => setReplay(n => n + 1)}>重播</button>
      </header>
      <GlideThumb role="group" aria-label="统计范围" activeKey={range}
        className="flex h-11 rounded-[22px] bg-[rgb(20_24_33/0.06)] p-1">
        {ranges.map((name, i) => (
          <button type="button" key={name} data-thumb-key={i} aria-pressed={range === i}
            className="flex-1 rounded-[18px] text-[15px] font-medium text-[var(--nx-ink-2)] aria-pressed:font-bold aria-pressed:text-[var(--nx-ink)]"
            onClick={() => { setRange(i); setPeriod(1); }}>{name}</button>
        ))}
      </GlideThumb>
      <GlideThumb role="group" aria-label="选择时间段" variant="underline" activeKey={period}
        className="nx-scroll nx-num -mt-1 -mr-[22px] -mb-1.5 flex h-11 gap-[22px] overflow-x-auto pr-[22px] pl-1.5">
        {periods[range].map((name, i) => (
          <button type="button" key={name} data-thumb-key={i} aria-pressed={period === i}
            className="shrink-0 text-[15px] font-medium whitespace-nowrap text-[var(--nx-ink-3)] aria-pressed:font-bold aria-pressed:text-[var(--aci)]"
            onClick={() => setPeriod(i)}>{name}</button>
        ))}
      </GlideThumb>
      <GlassCard className="flex" style={{ padding: "18px 6px" }}>
        {[total, [88, 85, 299][range], range === 0 ? 7 : 20].map((n, i) => (
          <div className="flex flex-1 flex-col items-center gap-2 leading-none" key={i}>
            <span className="text-[13px] text-[var(--nx-ink-3)]">{metrics[0][i]}</span>
            <span className="nx-num text-[30px] font-bold tracking-[-0.6px]">
              <CountUp value={n} playKey={playKey} />
              <span className="ml-0.5 text-[13px] font-semibold tracking-normal text-[var(--nx-ink-2)]">{metrics[1][i]}</span>
            </span>
          </div>
        ))}
      </GlassCard>
      <Trend range={range} values={values} total={total} playKey={playKey} today={period === 1} />
      {range === 0 && <Heat shift={shift} today={period === 1} />}
      <Distribution range={range} playKey={playKey} total={total} />
      {range === 1 && <Bars playKey={playKey} />}
      <GlassCard>
        <button type="button" role="switch" aria-checked={allDay} onClick={() => setAllDay(!allDay)}
          className="flex h-[52px] w-full items-center justify-between rounded-[18px] bg-white px-[18px] font-semibold">
          全天<SwitchKnob on={allDay} />
        </button>
      </GlassCard>
    </div>
  );
}
