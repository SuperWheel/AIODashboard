import { memo, useMemo } from "react";
import { countTicks, percentTicks } from "./chart";
import { OutcomeBar, WeekdayBars } from "./Bars";
import { Card, FiguresCard, PlainRow, PlainRows } from "./Card";
import {
  dailyAverage,
  dailyPoints,
  monthlyPoints,
  onTimePoints,
  onTimeTrend,
  pendingLabel,
  percent,
  topIndex,
  wordCloudTitle,
  yearHeatTitle,
  yearRecords,
  type LinePoint,
} from "./describe";
import { busiestBand, weekdayAverages } from "./heat";
import { LineChart } from "./LineChart";
import { MonthHeat } from "./MonthHeat";
import { WEEKDAYS, type WeekStart } from "./periods";
import { StatNumber } from "./playback";
import { buildSlices } from "./pie";
import type { Selection } from "./selection";
import { TagPie } from "./TagPie";
import type { DoneItem, StatsPeriod, StatsReport } from "./types";
import { WeekHeat } from "./WeekHeat";
import { WordCloud } from "./WordCloud";
import { YearHeat as YearGrid } from "./YearHeat";

const YearHeat = memo(YearGrid);

export interface ReportProps {
  period: StatsPeriod;
  report: StatsReport;
  today: string;
  weekStart: WeekStart;
  loadDay: (day: string) => Promise<DoneItem[]>;
  selection: Selection | null;
  onSelect: (selection: Selection | null) => void;
}

const only = (selection: Selection | null, chart: string) =>
  selection?.chart === chart ? selection : null;

function describeLine(title: string, points: LinePoint[]): string {
  const known = points.filter((p) => p.value !== null);
  return `${title}：${known.map((p) => `${p.title} ${p.valueText}`).join("，")}`;
}

function TagsCard({ report, today, period, selection, onSelect }: ReportProps) {
  const slices = useMemo(() => buildSlices(report.tags), [report.tags]);
  if (slices.length === 0) return null;
  // 「其他」不是一个标签，不拿来当小结
  const named = slices.find((s) => s.stat.tag !== null);
  return (
    <Card title="标签分布" note={named && `${named.label}最多`}>
      <TagPie
        slices={slices}
        today={today}
        scope={period.scope}
        selected={only(selection, "tags")}
        onSelect={onSelect}
      />
    </Card>
  );
}

function WordsCard({ report, period, today }: ReportProps) {
  if (report.words.length === 0) return null;
  return (
    <Card title={wordCloudTitle(period, today)} note="按完成次数">
      <WordCloud words={report.words} />
    </Card>
  );
}

function DailyCard({
  report,
  period,
  today,
  selection,
  onSelect,
  month = false,
}: ReportProps & { month?: boolean }) {
  const points = useMemo(() => dailyPoints(period, report.days, today), [period, report.days, today]);
  const average = dailyAverage(report.days);
  return (
    <Card title="每天完成" note={<>日均 <StatNumber value={average} tenths /> 件</>}>
      <LineChart
        name="line"
        label={describeLine("每天完成的件数", points)}
        points={points}
        ticks={countTicks(Math.max(0, ...report.days.map((d) => d.done_count)))}
        height={month ? 156 : 150}
        inset={month ? 0 : 10}
        average={month ? average : undefined}
        selected={only(selection, "line")}
        onSelect={onSelect}
      />
    </Card>
  );
}

export function WeekReport(props: ReportProps) {
  const { report, period, today, selection, onSelect } = props;
  const busiest = busiestBand(report.bands);
  return (
    <>
      <FiguresCard
        figures={[
          { label: "完成", value: report.done_count, unit: "件" },
          { label: "按时", value: percent(report.on_time_count, report.done_count), unit: "%" },
          { label: "剩余", value: report.open_count, unit: "件" },
        ]}
      />
      <DailyCard {...props} />
      <Card title="完成时间" note={busiest ? `${busiest.label}最多` : undefined}>
        <WeekHeat
          from={period.from}
          today={today}
          bands={report.bands}
          selected={only(selection, "bands")}
          onSelect={onSelect}
        />
      </Card>
      <TagsCard {...props} />
      {report.pending.length > 0 && (
        <Card title="待处理的事项" note={<><StatNumber value={report.pending.length} /> 件</>}>
          <PlainRows>
            {report.pending.map((item) => (
              <PlainRow
                key={item.id}
                label={item.title}
                value={pendingLabel(item, today)}
                tone={item.late_days > 0 ? "late" : "quiet"}
              />
            ))}
          </PlainRows>
        </Card>
      )}
    </>
  );
}

export function MonthReport(props: ReportProps) {
  const { report, period, today, weekStart, loadDay, selection, onSelect } = props;
  const averages = useMemo(() => weekdayAverages(report.days), [report.days]);
  const top = topIndex(averages);
  const late = report.done_count - report.on_time_count;
  // 过去的月份没有「当前连续」，写那个月里最长的一段
  const streak = period.to >= today ? report.current_streak : report.longest_streak;
  return (
    <>
      <FiguresCard
        figures={[
          { label: "完成", value: report.done_count, unit: "件" },
          { label: "按时", value: percent(report.on_time_count, report.done_count), unit: "%" },
          { label: "连续", value: streak, unit: "天" },
        ]}
      />
      <DailyCard {...props} month />
      <Card title={`${period.label}热力图`} note={<><StatNumber value={report.active_days} /> 天活跃</>}>
        <MonthHeat
          period={period}
          today={today}
          days={report.days}
          weekStart={weekStart}
          loadDay={loadDay}
          selected={only(selection, "month")}
          onSelect={onSelect}
        />
      </Card>
      <WordsCard {...props} />
      <TagsCard {...props} />
      <Card title="完成情况" note={<>计划 <StatNumber value={report.done_count + report.open_count} /> 件</>}>
        <OutcomeBar onTime={report.on_time_count} late={late} open={report.open_count} />
      </Card>
      <Card title="一周里哪天完成得多" note={top >= 0 ? `周${WEEKDAYS[top]}最多` : undefined}>
        <WeekdayBars averages={averages} weekStart={weekStart} />
      </Card>
    </>
  );
}

export function YearReport(props: ReportProps) {
  const { report, period, today, weekStart, loadDay, selection, onSelect } = props;
  const monthly = useMemo(() => monthlyPoints(period, report.months, today), [period, report.months, today]);
  const rates = useMemo(() => onTimePoints(period, report.months, today), [period, report.months, today]);
  const knownRates = rates.flatMap((p) => (p.value === null ? [] : [p.value]));
  const records = useMemo(() => yearRecords(report.days, report.months, report.longest_streak), [report]);
  const average = report.months.length ? report.done_count / report.months.length : 0;
  return (
    <>
      <FiguresCard
        figures={[
          { label: "完成", value: report.done_count, unit: "件" },
          { label: "活跃", value: report.active_days, unit: "天" },
          { label: "最长连续", value: report.longest_streak, unit: "天" },
        ]}
      />
      <Card title="每月完成" note={<>月均 <StatNumber value={Math.round(average)} /> 件</>}>
        <LineChart
          name="line"
          label={describeLine("每月完成的件数", monthly)}
          points={monthly}
          ticks={countTicks(Math.max(0, ...report.months.map((m) => m.done_count)))}
          selected={only(selection, "line")}
          onSelect={onSelect}
        />
      </Card>
      <Card title={yearHeatTitle(period, today)} note={<><StatNumber value={report.active_days} /> 天活跃</>}>
        <YearHeat
          period={period}
          today={today}
          days={report.days}
          weekStart={weekStart}
          loadDay={loadDay}
          selected={only(selection, "year")}
          onSelect={onSelect}
        />
      </Card>
      <WordsCard {...props} />
      <TagsCard {...props} />
      {knownRates.length > 0 && (
        <Card title="按时完成率" note={onTimeTrend(rates)}>
          <LineChart
            name="rate"
            label={describeLine("每月的按时完成率", rates)}
            points={rates}
            ticks={percentTicks(Math.min(...knownRates))}
            unit="%"
            height={140}
            selected={only(selection, "rate")}
            onSelect={onSelect}
          />
        </Card>
      )}
      {records.length > 0 && (
        <Card title={`${period.label}的纪录`}>
          <PlainRows>
            {records.map((r) => (
              <PlainRow key={r.label} label={r.label} value={r.value} tone="record" />
            ))}
          </PlainRows>
        </Card>
      )}
    </>
  );
}
