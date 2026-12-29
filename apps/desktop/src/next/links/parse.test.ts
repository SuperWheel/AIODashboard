import { describe, expect, it } from "vitest";
import { pageOf, parseLink } from "./parse";

describe("parseLink", () => {
  it.each([
    ["aiolist://overview", { to: "home" }],
    ["aiolist://todo", { to: "todo" }],
    ["aiolist://todo/t%2F1", { to: "todo_detail", id: "t/1" }],
    ["aiolist://calendar?day=2026-12-31", { to: "calendar", day: "2026-12-31" }],
    ["aiolist://stats?scope=month", { to: "stats", scope: "month" }],
    ["aiolist://days", { to: "days" }],
    ["aiolist://days/mom", { to: "special_day", id: "mom" }],
    ["aiolist://settings/model", { to: "settings", row: "model_service" }],
    ["aiolist://settings/appearance", { to: "settings", row: "accent" }],
    ["aiolist://settings/system", { to: "settings", row: "system" }],
    ["aiolist://settings/reminder", { to: "settings", row: "reminder_access" }],
    ["AIOLIST://settings/", { to: "settings" }],
  ])("%s", (url, target) => {
    expect(parseLink(url)).toEqual(target);
  });

  it("后面写错的回到那个页面，页面不认识的不理", () => {
    expect(parseLink("aiolist://calendar?day=2026-02-30")).toEqual({ to: "calendar" });
    expect(parseLink("aiolist://stats?scope=decade")).toEqual({ to: "stats" });
    expect(parseLink("aiolist://settings/toString")).toEqual({ to: "settings" });
    expect(parseLink("aiolist://todo?q=体检")).toEqual({ to: "todo", q: "体检" });
    for (const url of ["aiolist://nowhere", "aiolist://new/other", "aiolist://todo/%E0%A4%A", "https://todo", "javascript:alert(1)", ""]) {
      expect(parseLink(url)).toBeNull();
    }
  });

  it("新建待办预填标题和时间，写错的时间只留日期", () => {
    expect(parseLink("aiolist://new/todo?title=%E5%BC%80%E4%BC%9A+1&start=2026-12-31T15:00&end=2026-12-31T16:00")).toEqual({
      to: "new_todo", title: "开会 1",
      schedule: { start: { day: "2026-12-31", time: "15:00", period: null }, end: { day: "2026-12-31", time: "16:00" }, all_day: false },
    });
    expect(parseLink("aiolist://new/todo?start=2026-12-31T25:00")).toMatchObject({ title: "", schedule: { start: { time: null }, end: null } });
    expect(parseLink("aiolist://new/todo?start=2026-12-31T15:00&end=2026-12-30")).toMatchObject({ schedule: { end: null } });
    expect(parseLink("aiolist://new/todo?end=2026-12-31")).toMatchObject({ schedule: { start: null, end: { day: "2026-12-31" } } });
    expect(parseLink("aiolist://new/todo?start=2026-12-31&period=evening&all_day=1"))
      .toMatchObject({ schedule: { start: { time: null, period: "evening" }, all_day: true } });
    expect(parseLink("aiolist://new/todo?start=2026-12-31T15:00&period=evening")).toMatchObject({ schedule: { start: { period: null } } });
    expect(parseLink("aiolist://new/todo")).toEqual({ to: "new_todo", title: "", schedule: null });
    expect(parseLink("aiolist://new/todo?tag=tag_019b5f3e-7c1a-7a10-9f00-0123456789ab")).toEqual({ to: "new_todo", title: "", schedule: null, tag: "tag_019b5f3e-7c1a-7a10-9f00-0123456789ab" });
    for (const bad of ["", "学习", "todo_1", "tag_%2F.."]) expect(parseLink(`aiolist://new/todo?tag=${bad}`)).not.toHaveProperty("tag");
    expect(parseLink("aiolist://new/todo?repeat=weekly")).toMatchObject({ repeat: { unit: "weekly", interval: 1, weekdays: [] } });
    const custom = (query: string) => parseLink(`aiolist://new/todo?${query}`);
    expect(custom("repeat=weekly&repeat_interval=2&repeat_weekdays=7,3")).toMatchObject({ repeat: { unit: "weekly", interval: 2, weekdays: [3, 7] } });
    // 写错的部分按默认的算
    expect(custom("repeat=weekly&repeat_interval=100&repeat_weekdays=0,8")).toMatchObject({ repeat: { interval: 1, weekdays: [] } });
    expect(custom("repeat=monthly&repeat_interval=3&repeat_weekdays=1")).toMatchObject({ repeat: { unit: "monthly", interval: 3, weekdays: [] } });
    expect(parseLink("aiolist://new/todo?repeat=hourly")).not.toHaveProperty("repeat");
  });

  it("新建特殊日预填类型、名称和日期", () => {
    expect(parseLink("aiolist://new/special-day?kind=countdown&name=%E8%80%83%E8%AF%95&day=2027-08-28"))
      .toEqual({ to: "new_day", kind: "countdown", name: "考试", day: "2027-08-28", repeat: null });
    expect(parseLink("aiolist://new/special-day?kind=anniversary&repeat=none")).toMatchObject({ kind: "anniversary", repeat: "none" });
    expect(parseLink("aiolist://new/special-day?kind=x&day=y")).toEqual({ to: "new_day", kind: "birthday", name: "", day: null, repeat: null });
  });

  it("新建待办带上提醒、地点、备注、链接和子任务，写错的忽略", () => {
    expect(parseLink("aiolist://new/todo?title=a&remind=0&location=%E8%A5%BF%E7%AB%99&notes=%E5%B8%A6%E4%BC%9E&link=https%3A%2F%2Fa.cn%2Fx%3Fy%3D1&link=http://b.cn&child=%E8%AE%A2%E7%A5%A8&child=%20"))
      .toEqual({
        to: "new_todo", title: "a", schedule: null, remind: 0, location: "西站", notes: "带伞",
        links: ["https://a.cn/x?y=1", "http://b.cn"], children: ["订票"],
      });
    expect(parseLink("aiolist://new/todo?remind=-5&link=javascript:alert(1)&location=")).toEqual({ to: "new_todo", title: "", schedule: null });
    expect(parseLink("aiolist://new/todo?remind=1.5")).not.toHaveProperty("remind");
  });

  it("新建特殊日带上提醒、颜色和备注，没写提醒的用面板默认值", () => {
    const base = "aiolist://new/special-day?kind=birthday";
    expect(parseLink(`${base}&remind=0@08:30&remind=3@08:30&remind=3@08:30&color=%234c97d8&notes=x`))
      .toMatchObject({ remind: { days_before: [3, 0], time: "08:30" }, color: "#4C97D8", notes: "x" });
    expect(parseLink(`${base}&remind=none`)).toMatchObject({ remind: null });
    for (const bad of ["", "&remind=31@09:00", "&remind=1@25:00", "&color=red"]) {
      const target = parseLink(base + bad);
      expect(target).not.toHaveProperty("remind");
      expect(target).not.toHaveProperty("color");
    }
  });

  it("只有弹出来的那几种不换页", () => {
    const page = (url: string) => pageOf(parseLink(url)!);
    expect(page("aiolist://todo/1")).toBe("todo");
    expect(page("aiolist://days")).toBe("home");
    expect(page("aiolist://settings/model")).toBe("settings");
    expect(page("aiolist://new/todo")).toBeNull();
  });

  it("首尾两年的日期不收，月历翻不过去", () => {
    expect(parseLink("aiolist://calendar?day=9999-12-31")).toEqual(parseLink("aiolist://calendar"));
    expect(parseLink("aiolist://calendar?day=0001-01-01")).toEqual(parseLink("aiolist://calendar"));
  });
});
