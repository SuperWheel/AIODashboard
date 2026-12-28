import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { Card, PlainRow } from "./Card";
import { StatsTip } from "./Popover";
import { cardTiming, createEntrance, Playback, StatNumber } from "./playback";
import StatsPage from "./StatsPage";
import { MonthHeat } from "./MonthHeat";
import { WeekHeat } from "./WeekHeat";
import { YearHeat } from "./YearHeat";
import { WordCloud } from "./WordCloud";
import { cached, invalidate, readReport } from "./reportCache";
import { periodsOf } from "./periods";
import { MonthReport, WeekReport, YearReport } from "./reports";
import { sampleStatsSource, SAMPLE_TODAY } from "./sample";

vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return { ...react, useLayoutEffect: react.useEffect };
});

it("趋势和纪录只滚动统计值，保留日期及单位", () => {
  const html = renderToStaticMarkup(
    <Playback.Provider value="play">
      <ul>
        <PlainRow label="按时完成率" value="比 1 月高 14 个点" tone="quiet" />
        <PlainRow label="完成最多的一天" value="8月4日 · 7 件" tone="record" />
      </ul>
    </Playback.Provider>,
  );
  expect(html.match(/class="mo-count-final">\d+/g)).toEqual([
    'class="mo-count-final">14', 'class="mo-count-final">7',
  ]);
  const text = html.replace(/<[^>]+>/g, "");
  expect(text).toContain("比 1 月高 14 个点");
  expect(text).toContain("8月4日 · 7 件");
});

it("统计小窗共用一个非模态弹层，尖角随定位翻转", () => {
  const selected = {
    chart: "bands",
    id: "2026-12-26 morning",
    label: "周六上午完成的 2 件",
    content: "周六 · 上午",
    anchor: { left: 178, top: 2, width: 34, height: 30 },
    bounds: { left: 138, top: 2, width: 312, height: 145 },
    width: 196,
    roomy: true,
  };
  const html = renderToStaticMarkup(<StatsTip selected={selected} onSelect={() => {}} />);
  expect(html.match(/role="dialog"/g)).toHaveLength(1);
  expect(html).not.toContain("aria-modal");
  expect(html).toContain(selected.label);
  expect(html).toContain("group-data-[placement=top]:-bottom-");
  expect(html).toContain("group-data-[placement=bottom]:-top-");
  expect(renderToStaticMarkup(<StatsTip selected={null} onSelect={() => {}} />)).toBe("");
});

it("首次有数据才占用入场，严格模式重装保留资格，离开或减少动态后不补播", () => {
  const claim = createEntrance();
  const first = {};
  expect(claim({}, false, false)).toBe(false);
  expect(claim(first, true, false)).toBe(true);
  expect(claim(first, true, false)).toBe(true);
  expect(claim({}, true, false)).toBe(false);
  const reduced = createEntrance();
  expect(reduced({}, true, true)).toBe(false);
  expect(reduced({}, true, false)).toBe(false);
});

it("每张卡片各自错峰，内部内容在淡入开始 60ms 后启动", () => {
  expect(cardTiming(150, 120, 0, 5)).toEqual({ delay: 30, playAfter: 90 });
  expect(cardTiming(150, 120, 1, 5)).toEqual({ delay: 58, playAfter: 118 });
  expect(cardTiming(380, 380, 0, 5)).toEqual({ delay: 0, playAfter: 60 });
  expect(cardTiming(150, 2000, 4, 5)).toEqual({ delay: 0, playAfter: 60 });
});

it("等待时与播放时使用相同的最终值占宽，零值只覆盖在占位上", () => {
  const render = (status: "waiting" | "play") => renderToStaticMarkup(
    <Playback.Provider value={status}>
      <StatNumber value={324} />件，日均<StatNumber value={12} tenths />件
    </Playback.Provider>,
  );
  const waiting = render("waiting");
  const finalValues = /<span class="mo-count-final">[\d.]+<\/span>/g;
  expect(waiting.match(finalValues)).toEqual([
    '<span class="mo-count-final">324</span>', '<span class="mo-count-final">12.0</span>',
  ]);
  expect(waiting.match(finalValues)).toEqual(render("play").match(finalValues));
  expect(waiting).toContain('<span aria-hidden="true" class="mo-count-digits">0</span></span>件');
  expect(waiting).toContain('<span aria-hidden="true" class="mo-count-digits">0.0</span></span>件');
});

it("等待数字启动时，热力图和词云已经随卡片显示", async () => {
  const period = periodsOf("year", SAMPLE_TODAY)[1];
  const report = await sampleStatsSource.report(period);
  const common = { today: SAMPLE_TODAY, selected: null, onSelect: () => {} };
  const heat = { ...common, days: report.days, loadDay: sampleStatsSource.dayItems };
  const html = renderToStaticMarkup(
    <Playback.Provider value="waiting">
      <WeekHeat {...common} from="2026-12-21" bands={[]} />
      <MonthHeat {...heat} weekStart={0} period={periodsOf("month", SAMPLE_TODAY)[1]} />
      <YearHeat {...heat} weekStart={0} period={period} />
      <WordCloud words={report.words} />
    </Playback.Provider>,
  );
  expect(html).toContain("早上");
  expect(html).toContain("今天");
  expect(html).toContain("12月");
  expect(html).toMatch(/<text [^>]*>晨跑<\/text>/);
  expect(html).not.toMatch(/data-mo-wait|visibility[=:]"?hidden/);
});

it("静态小结和计数直接输出最终值，保留单位和小数位", () => {
  const html = renderToStaticMarkup(
    <Card title="按时完成率" note="比 1 月高 14 个点">
      <StatNumber value={36} /> 件，日均 <StatNumber value={5} tenths /> 件
    </Card>,
  );
  expect(html.replace(/<[^>]+>/g, "")).toContain("比 1 月高 14 个点36 件，日均 5.0 件");
  expect(html).not.toContain("mo-count");
});

it.each(["week", "month", "year"] as const)("%s 静态报告首帧包含实际数字和曲线，无等待或揭幕遮罩", async scope => {
  const period = periodsOf(scope, SAMPLE_TODAY)[1];
  const report = await sampleStatsSource.report(period);
  const Report = { week: WeekReport, month: MonthReport, year: YearReport }[scope];
  const html = renderToStaticMarkup(
    <Report period={period} report={report} today={SAMPLE_TODAY} weekStart={0}
      loadDay={sampleStatsSource.dayItems} selection={null} onSelect={() => {}} />,
  );
  expect(html.replace(/<[^>]+>/g, "")).toContain("完成" + report.done_count + "件");
  expect(html).toMatch(/<path d="M[^"]+C/);
  expect(html).toContain("mo-pie-slice");
  expect(html).not.toMatch(/data-mo-wait|visibility[=:]"?hidden|mo-count|<mask|<clipPath/);
});

it("重挂整页首帧可直接使用已过期的当前报告，左右预读内容不占布局", async () => {
  const source = { ...sampleStatsSource };
  const periods = periodsOf("week", SAMPLE_TODAY);
  for (const period of periods.slice(0, 3)) await readReport(source, period);
  invalidate(source);
  const html = renderToStaticMarkup(<StatsPage source={source} />);
  const report = cached(source, periods[1])!;
  expect(html.replace(/<[^>]+>/g, "")).toContain("完成" + report.done_count + "件");
  expect(html.match(/<h2[^>]*>每天完成/g)).toHaveLength(1);
  expect(html).not.toMatch(/data-mo-wait|mo-count|visibility[=:]"?hidden|translateX|will-change/);
  expect(html.match(/class="mo-pager-side"/g)).toHaveLength(2);
});
