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
    ["aiolist://settings/calendar", { to: "settings", row: "system_export" }],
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

  const due = (day: string, time: string | null = null) => ({ start: null, end: { day, time }, all_day: false });
  const span = (from: string, to: string, all_day = false) => {
    const side = (text: string) => ({ day: text.slice(0, 10), time: text.slice(11) || null });
    return { start: side(from), end: side(to), all_day };
  };

  it("新建待办预填标题和到期时间，写错的钟点只留日期", () => {
    expect(parseLink("aiolist://new/todo?title=%E4%BA%A4%E6%8A%A5%E5%91%8A+1&due=2026-12-31T15:00")).toEqual({
      to: "new_todo", title: "交报告 1", schedule: due("2026-12-31", "15:00"),
    });
    expect(parseLink("aiolist://new/todo?due=2026-12-31T25:00")).toMatchObject({ schedule: due("2026-12-31") });
    expect(parseLink("aiolist://new/todo?due=2026-02-30")).toMatchObject({ schedule: null });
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

  it("旧地址：只有一头的当到期，时段忽略，起止都有的是日程", () => {
    expect(parseLink("aiolist://new/todo?start=2026-12-31&period=evening&all_day=1"))
      .toEqual({ to: "new_todo", title: "", schedule: due("2026-12-31") });
    expect(parseLink("aiolist://new/todo?start=2026-12-31T15:00")).toMatchObject({ to: "new_todo", schedule: due("2026-12-31", "15:00") });
    expect(parseLink("aiolist://new/todo?end=2026-12-31")).toMatchObject({ to: "new_todo", schedule: due("2026-12-31") });
    expect(parseLink("aiolist://new/todo?title=a&start=2026-12-31T15:00&end=2026-12-31T16:00&remind=15"))
      .toEqual({ to: "new_event", title: "a", schedule: span("2026-12-31T15:00", "2026-12-31T16:00"), reminders: [15] });
    // 结束早于开始的当作没给；带子任务的只能是待办，到期取结束
    expect(parseLink("aiolist://new/todo?start=2026-12-31T15:00&end=2026-12-30"))
      .toMatchObject({ to: "new_todo", schedule: due("2026-12-31", "15:00") });
    expect(parseLink("aiolist://new/todo?start=2026-12-31T15:00&end=2026-12-31T16:00&child=x"))
      .toMatchObject({ to: "new_todo", schedule: due("2026-12-31", "16:00"), children: ["x"] });
  });

  it("新建日程预填起止、全天、颜色和其他各项", () => {
    const event = (query: string) => parseLink(`aiolist://new/event?${query}`);
    expect(event("title=a&start=2026-12-31T15:00&end=2026-12-31T16:30&color=%23087f5b&remind=0,15&repeat=weekly&location=b&notes=c&link=https://a.cn&tag=tag_1&child=x"))
      .toEqual({
        to: "new_event", title: "a", schedule: span("2026-12-31T15:00", "2026-12-31T16:30"), color: "#087F5B", reminders: [0, 15],
        repeat: { unit: "weekly", interval: 1, weekdays: [] }, location: "b", notes: "c", links: ["https://a.cn"], tag: "tag_1",
      });
    expect(event("start=2026-12-30&end=2026-12-31&all_day=1")).toMatchObject({ schedule: span("2026-12-30", "2026-12-31", true) });
    // 只知道开始时，和后端一样补一小时或当天
    expect(event("start=2026-12-31T23:30")).toMatchObject({ schedule: span("2026-12-31T23:30", "2027-01-01T00:30") });
    expect(event("start=2026-12-31T15:00&end=2026-12-31T14:00")).toMatchObject({ schedule: span("2026-12-31T15:00", "2026-12-31T16:00") });
    expect(event("start=2026-12-31T15:00&all_day=1")).toMatchObject({ schedule: span("2026-12-31", "2026-12-31", true) });
    expect(event("start=2026-12-30T15:00&end=2026-12-31")).toMatchObject({ schedule: span("2026-12-30T15:00", "2026-12-31T15:00") });
    expect(event("end=2026-12-31&color=red")).toEqual({ to: "new_event", title: "", schedule: null });
    expect(pageOf(event("title=a")!)).toBeNull();
  });

  it("提醒可以写几个，超过 366 天和第 5 个以后的丢掉", () => {
    const reminders = (query: string) => {
      const target = parseLink(`aiolist://new/todo?${query}`);
      return target?.to === "new_todo" ? target.reminders : null;
    };
    expect(reminders("remind=1440,15,15,0")).toEqual([0, 15, 1440]);
    expect(reminders("remind=0&remind=15")).toEqual([0, 15]);
    expect(reminders("remind=15")).toEqual([15]);
    expect(reminders("remind=527040,527041")).toEqual([527040]);
    expect(reminders("remind=0,5,15,30,60,120")).toEqual([0, 5, 15, 30, 60]);
    for (const bad of ["527041", "999999", "-5", "1.5", "", "x"]) expect(reminders(`remind=${bad}`)).toBeUndefined();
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
        to: "new_todo", title: "a", schedule: null, reminders: [0], location: "西站", notes: "带伞",
        links: ["https://a.cn/x?y=1", "http://b.cn"], children: ["订票"],
      });
    expect(parseLink("aiolist://new/todo?remind=-5&link=javascript:alert(1)&location=")).toEqual({ to: "new_todo", title: "", schedule: null });
    expect(parseLink("aiolist://new/todo?remind=1.5")).not.toHaveProperty("reminders");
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
