import { invoke, isTauri } from "@tauri-apps/api/core";
import { expect, it, vi } from "vitest";
import { browse } from "./browse";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => {}), isTauri: vi.fn(() => true) }));

it("https 用系统浏览器打开；http 和网页里交给链接自己跳转", async () => {
  await browse("https://a.test/");
  expect(invoke).toHaveBeenCalledExactlyOnceWith("open_external", { url: "https://a.test/" });
  expect(browse("http://a.test/")).toBeNull();
  vi.mocked(isTauri).mockReturnValue(false);
  expect(browse("https://a.test/")).toBeNull();
  expect(invoke).toHaveBeenCalledTimes(1);
});
