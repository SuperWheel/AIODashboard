import { describe, expect, it } from "vitest";
import { buildCatalog } from "./catalog";
import { ACCENTS, DEFAULTS, accentCss, orbFilter, parsePreferences } from "./preferences";
import { highlight, searchSettings } from "./match";
import { describeSync, serverHost, timeAgo } from "./sync";

const items = buildCatalog({
  preferences: DEFAULTS,
  accentName: "翠绿",
  syncValue: "已连接",
  server: "sync.example.com",
  tokenSet: true,
  version: "0.0.4",
  classic: true,
});
const names = (query: string) => searchSettings(items, query).map((h) => h.item.name);
const hits = (segments: { text: string; hit: boolean }[]) =>
  segments.filter((s) => s.hit).map((s) => s.text);

describe("搜索设置", () => {
  it("名称、分组、取值三处都算，名称命中的在前", () => {
    expect(names("同步")).toEqual(["同步服务器", "立即同步", "状态", "访问令牌"]);
    expect(names("0.0.4")).toEqual(["版本"]);
    expect(names("外观")).toEqual(["主题色", "明暗"]);
  });

  it("只标最靠前的那一处", () => {
    const [server, now, status] = searchSettings(items, "同步");
    expect([hits(server.name), hits(server.group)]).toEqual([["同步"], []]);
    expect(now.group).toEqual([{ text: "同步 · 状态", hit: false }]);
    expect([hits(status.name), hits(status.group)]).toEqual([[], ["同步"]]);
    const [host] = searchSettings(items, "这台");
    expect(host.value).toEqual([
      { text: "这台", hit: true },
      { text: "设备", hit: false },
    ]);
  });

  it("不分大小写，忽略首尾空格", () => {
    expect(names(" SYNC ")).toEqual(["同步服务器"]);
    expect(names("aiolist")).toEqual(["应用"]);
  });

  it("空白和搜不到都没有结果", () => {
    expect(names("  ")).toEqual([]);
    expect(names("蓝牙")).toEqual([]);
  });

  it("一段文字里命中几次就标几次", () => {
    expect(highlight("同步、不同步", "同步")).toEqual([
      { text: "同步", hit: true },
      { text: "、不", hit: false },
      { text: "同步", hit: true },
    ]);
    expect(highlight("状态", "")).toEqual([{ text: "状态", hit: false }]);
    expect(highlight("", "状")).toEqual([]);
    // 正则里的特殊字符按原样匹配
    expect(highlight("0.0.4", ".")).toHaveLength(5);
  });

  it("手机上没有「回到经典界面」", () => {
    const mobile = buildCatalog({
      preferences: DEFAULTS, accentName: "", syncValue: "", server: "", tokenSet: false,
      version: "", classic: false,
    });
    expect(mobile.some((i) => i.row === "classic")).toBe(false);
    // 没有导出命令时搜索里也不能搜到
    expect(mobile.some((i) => i.row === "export")).toBe(false);
  });
});

describe("同步状态", () => {
  const now = Date.parse("2026-12-26T10:00:00Z");
  const config = { url: "https://sync.example.com", token_set: true };
  const status = { pending_count: 0, cursor: 0, last_success_at: "2026-12-26T09:58:00Z", last_error: null };

  it("各种情况各写一句", () => {
    expect(describeSync(config, status, now)).toMatchObject({
      value: "已连接", detail: "已连接 · 2 分钟前同步过", tone: "ok", ready: true,
    });
    expect(describeSync(config, { ...status, last_success_at: "2026-12-26T10:00:00Z", pending_count: 3 }, now).detail)
      .toBe("已连接 · 刚刚同步过 · 3 条待上传");
    expect(describeSync(config, { ...status, last_error: "无法连接" }, now)).toMatchObject({
      detail: "无法连接", tone: "bad",
    });
    expect(describeSync(config, { ...status, last_success_at: null }, now).value).toBe("未同步");
    expect(describeSync({ url: null, token_set: false }, status, now)).toMatchObject({
      value: "未设置", ready: false,
    });
    expect(describeSync(null, null, now).ready).toBe(false);
  });

  it("时间和地址的短写", () => {
    expect(timeAgo("2026-12-26T07:10:00Z", now)).toBe("2 小时前");
    expect(timeAgo("2026-12-24T09:00:00Z", now)).toBe("2 天前");
    expect(serverHost("https://sync.example.com/base")).toBe("sync.example.com");
    expect(serverHost("http://localhost:8787")).toBe("localhost:8787");
    expect(serverHost(null)).toBe("未设置");
  });
});

describe("本机设置", () => {
  it("存坏了或缺字段时回到默认", () => {
    expect(parsePreferences(null)).toEqual(DEFAULTS);
    expect(parsePreferences("{oops")).toEqual(DEFAULTS);
    expect(parsePreferences('"text"')).toEqual(DEFAULTS);
    expect(parsePreferences('{"accent":"pink","week_start":6,"hold_to_talk":false}')).toEqual({
      ...DEFAULTS, week_start: 6, hold_to_talk: false,
    });
  });

  it("翠绿不覆盖令牌，其他颜色按画布的算法推出来", () => {
    expect(accentCss("green")).toBe("");
    const css = accentCss("blue");
    expect(css).toContain("--ac: #2F7FD8");
    expect(css).toContain("--aci: rgb(35 94 160)");
    expect(css).toContain("--nx-bg-top: rgb(226 237 250)");
  });

  it("小球的换色滤镜：翠绿不加，其他颜色各不相同且结果固定", () => {
    expect(accentCss("green")).not.toContain("--nx-orb-filter");
    const others = ACCENTS.filter((a) => a.key !== "green");
    const filters = others.map((a) => orbFilter(a.color));
    others.forEach((a, i) => expect(accentCss(a.key)).toContain(`--nx-orb-filter: ${filters[i]};`));
    expect(new Set(filters).size).toBe(others.length);
    expect(Object.fromEntries(others.map((a, i) => [a.key, filters[i]]))).toMatchInlineSnapshot(`
      {
        "amber": "hue-rotate(-122.4deg) saturate(1.115) invert(1) brightness(0.894) invert(1)",
        "blue": "hue-rotate(60.8deg) saturate(1.094) invert(1) brightness(0.996) invert(1)",
        "graphite": "hue-rotate(71.4deg) saturate(0.260) invert(1) brightness(1.120) invert(1)",
      }
    `);
  });

  it("小球的换色滤镜：翠绿换算到自己等于不变，纯灰不会带出色相", () => {
    expect(orbFilter("#059669")).toBe("hue-rotate(0.0deg) saturate(1.000) invert(1) brightness(1.000) invert(1)");
    expect(orbFilter("#808080")).toContain("saturate(0.000)");
  });
});
