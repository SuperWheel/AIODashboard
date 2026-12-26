import { describe, expect, it } from "vitest";
import { isMobileUserAgent, resolveShell } from "./entry";

describe("resolveShell", () => {
  it("手机永远进新外壳", () => {
    expect(resolveShell({ mobile: true, query: "classic", stored: "classic" })).toBe("next");
  });
  it("桌面缺省进经典界面", () => {
    expect(resolveShell({ mobile: false, query: null, stored: null })).toBe("classic");
    expect(resolveShell({ mobile: false, query: "x", stored: "y" })).toBe("classic");
  });
  it("桌面按本机设置，地址栏参数优先", () => {
    expect(resolveShell({ mobile: false, query: null, stored: "next" })).toBe("next");
    expect(resolveShell({ mobile: false, query: "classic", stored: "next" })).toBe("classic");
  });
});

describe("isMobileUserAgent", () => {
  it("识别安卓与 iPhone，不误伤 macOS WebView", () => {
    expect(isMobileUserAgent("Mozilla/5.0 (Linux; Android 15; Pixel 9)")).toBe(true);
    expect(isMobileUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 19_0)")).toBe(true);
    expect(isMobileUserAgent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe(false);
  });
});
