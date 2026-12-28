import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULTS } from "./preferences";
import { changedPreferences, tauriSettingsSource as source } from "./source";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: vi.fn() }));

const call = vi.mocked(invoke);
let backend: Record<string, unknown>;
const local = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (key: string) => local.get(key) ?? null,
  setItem: (key: string, value: string) => void local.set(key, value),
});

beforeEach(async () => {
  local.clear();
  backend = {};
  call.mockReset().mockImplementation(async (command, args) => {
    if (command === "preferences_set") Object.assign(backend, (args as { patch: object }).patch);
    return { ...backend };
  });
  // 上一条用例没存完的先存掉
  await source.pullPreferences();
  local.clear();
  for (const key of Object.keys(backend)) delete backend[key];
});

describe("设置的两份存储", () => {
  it("只把改过的几项写给后端", async () => {
    source.savePreferences({ ...DEFAULTS, week_start: 6 });
    expect(source.readPreferences().week_start).toBe(6);
    await source.pullPreferences();
    expect(backend).toEqual({ week_start: 6 });
    expect(changedPreferences(DEFAULTS, DEFAULTS)).toEqual({});
  });

  it("后端还是空的，就把本机现有的交给它", async () => {
    local.set("aio-next-preferences", JSON.stringify({ ...DEFAULTS, accent: "blue" }));
    expect((await source.pullPreferences()).accent).toBe("blue");
    expect(backend).toMatchObject({ ...DEFAULTS, accent: "blue" });
  });

  it("助手改过的盖到本机，没存过和不认识的值不动本机", async () => {
    local.set("aio-next-preferences", JSON.stringify({ ...DEFAULTS, accent: "blue" }));
    backend = { week_start: 6, theme: "看不懂" };
    expect(await source.pullPreferences()).toEqual({ ...DEFAULTS, accent: "blue", week_start: 6 });
    expect(source.readPreferences().week_start).toBe(6);
  });

  it("刚改完就读，等写入落定，不会被旧值盖回来", async () => {
    backend = { week_start: 0 };
    let release = () => {};
    const usual = call.getMockImplementation()!;
    call.mockImplementationOnce(async (...args) => {
      await new Promise<void>((done) => { release = done; });
      return usual(...args);
    });
    source.savePreferences({ ...DEFAULTS, week_start: 6 });
    const pulled = source.pullPreferences();
    await new Promise((done) => setTimeout(done));
    release();
    expect((await pulled).week_start).toBe(6);
  });

  it("后端读不出来时抛错，本机的不变", async () => {
    call.mockRejectedValue("没有这个命令");
    source.savePreferences({ ...DEFAULTS, week_start: 6 });
    await expect(source.pullPreferences()).rejects.toBeTruthy();
    expect(source.readPreferences().week_start).toBe(6);
  });

  it("读的途中又改了，旧值不会盖回来", async () => {
    backend = { accent: "green" };
    const usual = call.getMockImplementation()!;
    call.mockImplementationOnce(async (...args) => {
      const old = await usual(...args);
      source.savePreferences({ ...source.readPreferences(), accent: "blue" });
      return old;
    });
    expect((await source.pullPreferences()).accent).toBe("blue");
    expect(backend.accent).toBe("blue");
  });

  it("后端没存进去的留着，下次读之前补上", async () => {
    backend = { week_start: 0 };
    call.mockRejectedValueOnce("磁盘满了");
    source.savePreferences({ ...DEFAULTS, week_start: 6 });
    await new Promise((done) => setTimeout(done));
    expect(backend.week_start).toBe(0);
    expect((await source.pullPreferences()).week_start).toBe(6);
    expect(backend.week_start).toBe(6);
  });

  it("后端给的值不认识时，本机原来的不变", async () => {
    local.set("aio-next-preferences", JSON.stringify({ ...DEFAULTS, theme: "dark" }));
    backend = { theme: "看不懂", accent: "blue" };
    expect(await source.pullPreferences()).toMatchObject({ theme: "dark", accent: "blue" });
  });
});

describe("版本号", () => {
  it("显示构建时写入的四段版本号", async () => {
    expect(await source.version()).toMatch(/^\d+\.\d+\.\d+\.\d+$/);
  });
});
