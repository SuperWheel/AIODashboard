import { describe, expect, it } from "vitest";
import { demoDays, DEMO_TODAY } from "./demo/source";
import { viewDay } from "./schedule";
import { cardText, figure, rowText, tileDate, viewLabel } from "./text";
import type { SpecialDay } from "./types";

const all = new Map(demoDays().map((d) => [d.id, d]));
const view = (id: string, today = DEMO_TODAY, over: Partial<SpecialDay> = {}) =>
  viewDay({ ...all.get(id)!, ...over }, today);
const said = (id: string, today?: string, roomy = false) => {
  const f = figure(view(id, today), roomy);
  return `${f.big}|${f.unit}`;
};

describe("卡片上的大字", () => {
  it("平时", () => {
    expect(said("mom")).toBe("5|天后");
    expect(said("together")).toBe("明天|3 周年");
    expect(said("defense")).toBe("79|天后");
    expect(said("job")).toBe("203|天后");
    expect(said("job", undefined, true)).toBe("203|天后 · 2 周年");
  });

  it("当天", () => {
    expect(said("mom", "2026-12-31")).toBe("今天|52 岁");
    expect(said("together", "2026-12-27")).toBe("3|周年");
    expect(said("defense", "2027-03-15")).toBe("今天|到了");
  });

  it("开始和出生的那一天没有年数", () => {
    expect(said("together", "2023-12-27")).toBe("今天|开始");
    expect(said("mom", "1974-12-31")).toBe("今天|出生");
  });

  it("过了的倒数日写几天前", () => expect(said("defense", "2027-03-18")).toBe("3|天前"));
});

it("读屏标签和日期", () => {
  expect(tileDate(view("together"))).toBe("12/27 周日");
  expect(viewLabel(view("job"))).toBe("纪念日：入职，203天后 · 2 周年，7/17 周六");
});

describe("日历里的一行", () => {
  it("平时", () => {
    expect(rowText(view("mom"))).toEqual({ title: "妈妈生日", sub: "生日 · 12月31日 周四", side: "5 天后" });
    expect(rowText(view("defense"))).toEqual({ title: "开题答辩", sub: "倒数日 · 2027 年 3 月 15 日", side: "79 天后" });
  });

  it("当天", () => {
    expect(rowText(view("together", "2026-12-27"))).toEqual({
      title: "在一起 3 周年", sub: "纪念日 · 2023 年 12 月 27 日起", side: "今天",
    });
    expect(rowText(view("mom", "2026-12-31")).sub).toBe("生日 · 满 52 岁");
  });
});

describe("贺卡", () => {
  const facts = (id: string, today?: string) => cardText(view(id, today)).facts.map((f) => `${f.label} ${f.value}`);

  it("三种类型和画板一致", () => {
    expect(cardText(view("together"))).toMatchObject({ big: "3", unit: "周年", line: "明天 · 12月27日 周日" });
    expect(facts("together")).toEqual(["开始于 2023/12/27", "已经 1095 天", "提醒 当天 9:00"]);
    expect(cardText(view("mom"))).toMatchObject({ big: "5", unit: "天后", line: "12月31日 周四 · 满 52 岁" });
    expect(facts("mom")).toEqual(["出生 1974/12/31", "今年 52 岁", "提醒 提前 1 天"]);
    expect(cardText(view("defense"))).toMatchObject({ big: "79", unit: "天后", line: "2027年3月15日 周一" });
    expect(facts("defense")).toEqual(["目标日 2027/03/15", "还有 11 周 2 天", "提醒 提前 3 天"]);
  });

  it("下一次在明年时写清年份", () => {
    expect(cardText(view("dad")).line).toBe("2027年2月7日 周日 · 满 55 岁");
    expect(facts("dad")[1]).toBe("明年 55 岁");
  });

  it("生日当天和前一天", () => {
    expect(cardText(view("mom", "2026-12-31"))).toMatchObject({ big: "52", unit: "岁", line: "今天 · 12月31日 周四" });
    expect(cardText(view("mom", "2026-12-30"))).toMatchObject({ big: "明天", unit: "", word: true });
  });

  it("倒数日当天和过了之后", () => {
    expect(cardText(view("defense", "2027-03-15"))).toMatchObject({ big: "今天", unit: "到了" });
    expect(cardText(view("defense", "2027-03-25"))).toMatchObject({ big: "10", unit: "天前" });
    expect(facts("defense", "2027-03-25")).toEqual(["目标日 2027/03/15", "已过 1 周 3 天", "提醒 已结束"]);
  });

  it("还没开始的纪念日和没有提醒", () => {
    const future = cardText(view("together", DEMO_TODAY, { date: "2027-05-20", reminders: [] }));
    expect(future).toMatchObject({ big: "145", unit: "天后", line: "2027年5月20日 周四" });
    expect(future.facts.map((f) => f.value)).toEqual(["2027/05/20", "20 周 5 天", "不提醒"]);
  });
});
