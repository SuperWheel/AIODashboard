import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildCatalog } from "../catalog";
import { searchSettings } from "../match";
import { DEFAULTS } from "../preferences";
import KeySheet from "./KeySheet";
import {
  checkAddress,
  checkKey,
  describeModel,
  keyStaysValid,
  shortAddress,
  visibleModels,
} from "./logic";
import { createSampleModelSource, maskKey } from "./sample";
import type { ModelOption, ModelServiceSource } from "./types";

const FAKE_KEY = "not-a-real-key-for-tests";
const draft = {
  service_id: null,
  name: "测试服务",
  base_url: "https://api.example.org/v1",
  key: FAKE_KEY,
  model: "example-lite",
};
const make = () => createSampleModelSource(0);

describe("地址和密钥的检查", () => {
  it("只接受 https，没写协议的补上", () => {
    expect(checkAddress(" https://llm.example.com/v1/ ")).toEqual({
      ok: true, value: "https://llm.example.com/v1",
    });
    expect(checkAddress("llm.example.com:8443")).toEqual({
      ok: true, value: "https://llm.example.com:8443",
    });
    for (const bad of ["http://llm.example.com", "ftp://a.example", "https://", "", "有 空格"]) {
      expect(checkAddress(bad).ok, bad).toBe(false);
    }
  });

  it("地址里不收账号和参数，免得密钥混进去", () => {
    for (const bad of ["https://a:b@x.example", "https://x.example/?k=1", "https://x.example/#k"]) {
      expect(checkAddress(bad).ok, bad).toBe(false);
    }
  });

  it("密钥去掉首尾空白，中间不能有空格或中文", () => {
    expect(checkKey(` ${FAKE_KEY}\n`)).toEqual({ ok: true, value: FAKE_KEY });
    for (const bad of ["", "  ", "two words", "密钥"]) expect(checkKey(bad).ok, bad).toBe(false);
  });

  it("换了主机、端口后，已保存的密钥不能跟过去；只换路径可以", async () => {
    const { services } = await make().load();
    const keeps = (url: string) => keyStaysValid(services[1], checkAddress(url));
    expect(keeps("https://llm.example.com/v2")).toBe(true);
    expect(keeps("https://llm.example.org/v1")).toBe(false);
    expect(keeps("https://llm.example.com:8443/v1")).toBe(false);
    expect(keeps("http://llm.example.com/v1")).toBe(false);
    expect(keyStaysValid(null, checkAddress("https://llm.example.com"))).toBe(false);
  });

  it("遮挡写法只露开头和末四位，太短的整把不露", () => {
    expect(maskKey(FAKE_KEY)).toBe("not••••••••••••ests");
    expect(maskKey("short-key")).toBeNull();
    expect(shortAddress("https://llm.example.com/v1/")).toBe("llm.example.com/v1");
  });
});

describe("模型列表和取值", () => {
  const options = (n: number): ModelOption[] =>
    Array.from({ length: n }, (_, i) => ({ id: `m${i}`, name: `m${i}`, supports_thinking: true }));

  it("太多时先列几个，正在用的一定在里面", () => {
    const models = options(40);
    const folded = visibleModels(models, models[30], false);
    expect([folded.shown.length, folded.total]).toEqual([6, 40]);
    expect(folded.shown).toContain(models[30]);
    expect(visibleModels(models, models[30], true).shown).toHaveLength(40);
    expect(visibleModels(options(7), null, false).shown).toHaveLength(7);
  });

  it("手填的不在列表里时排在最前", () => {
    const own = { id: "own", name: "own", supports_thinking: false };
    expect(visibleModels([], own, false).shown).toEqual([own]);
    expect(visibleModels(options(2), own, false).shown.map((m) => m.id)).toEqual(["own", "m0", "m1"]);
  });

  it("三行的取值", async () => {
    const source = make();
    expect(describeModel(await source.load())).toEqual({
      service: "DeepSeek 官方", model: "V4.1-Flash", thinking: "低",
    });
    await source.chooseService("custom-1");
    expect(describeModel(await source.chooseModel("custom-1", "example-lite"))).toEqual({
      service: "公司网关", model: "example-lite", thinking: "模型不支持",
    });
    expect(describeModel(null)).toEqual({ service: "", model: "", thinking: "" });
  });
});

describe("设置搜索", () => {
  it("能搜到三行，名称、分组、取值都算", async () => {
    const items = buildCatalog({
      preferences: DEFAULTS, accentName: "", syncValue: "", server: "", tokenSet: false,
      version: "", classic: false, model: describeModel(await make().load()),
    });
    const rows = (query: string) => searchSettings(items, query).map((h) => h.item.row);
    expect(rows("模型")).toEqual(["model_service", "model"]);
    expect(rows("思考")).toEqual(["thinking"]);
    expect(rows("deepseek")).toEqual(["model_service"]);
    expect(rows("v4.1")).toEqual(["model"]);
    expect(rows("助手").slice(-5, -2)).toEqual(["model_service", "model", "thinking"]);
  });
});

describe("示例实现", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("密钥存进去就读不出来，也不碰本机存储和日志", async () => {
    const touched = vi.fn();
    const storage = new Proxy({}, { get: () => touched });
    for (const name of ["localStorage", "sessionStorage", "indexedDB"]) vi.stubGlobal(name, storage);
    vi.stubGlobal("fetch", touched);
    vi.stubGlobal("console", storage);
    const source = make();
    await source.setKey("official", FAKE_KEY);
    await source.saveService(draft);
    await source.test(draft);
    await source.listModels(draft);
    const text = JSON.stringify(await source.load());
    expect(text).not.toContain(FAKE_KEY);
    expect(text).toContain(maskKey(FAKE_KEY));
    expect(touched).not.toHaveBeenCalled();
    const named: (keyof ModelServiceSource)[] = Object.keys(source) as never;
    expect(named.filter((k) => /key/i.test(k))).toEqual(["setKey", "clearKey"]);
  });

  it("新加、修改、删除；删掉正在用的回到官方", async () => {
    const source = make();
    let now = await source.saveService(draft);
    const added = now.services[2];
    expect(added).toMatchObject({ name: "测试服务", key_saved: true, official: false });
    expect(now.service_id).toBe("official");
    now = await source.saveService({ ...draft, service_id: added.id, name: "改名", key: null });
    expect(now.services[2]).toMatchObject({ name: "改名", key_saved: true });
    await source.chooseService(added.id);
    now = await source.removeService(added.id);
    expect([now.services.length, now.service_id]).toEqual([2, "official"]);
    await expect(source.removeService("official")).rejects.toThrow();
  });

  it("清除密钥后标成没填", async () => {
    const { services } = await make().clearKey("official");
    expect(services[0]).toMatchObject({ key_saved: false, key_hint: null });
  });

  it("已保存的密钥不发往别的地址", async () => {
    const source = make();
    const moved = { ...draft, service_id: "custom-1", key: null };
    await expect(source.saveService(moved)).rejects.toThrow();
    expect(await source.test(moved)).toEqual({ ok: false, failure: "key_rejected" });
    expect((await source.listModels(moved)).ok).toBe(false);
  });

  it("几种失败", async () => {
    const source = make();
    expect(await source.test({ ...draft, base_url: "https://offline.example.com" })).toEqual({
      ok: false, failure: "unreachable",
    });
    expect(await source.test({ ...draft, key: "bad-key" })).toEqual({
      ok: false, failure: "key_rejected",
    });
    const nolist = { ...draft, base_url: "https://nolist.example.com" };
    expect(await source.test(nolist)).toEqual({ ok: true });
    expect((await source.listModels(nolist)).ok).toBe(false);
  });
});

describe("填密钥的面板", () => {
  it("已保存的密钥只写在占位文字里，输入框是空的", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {}); // useLayoutEffect 在服务端渲染时的提醒
    const source = make();
    const { services } = await source.load();
    const html = renderToStaticMarkup(
      <KeySheet source={source} service={services[0]} apply={(r) => r} onClose={() => {}} />,
    );
    const input = html.match(/<input[^>]*>/)?.[0] ?? "";
    expect(input).toContain('type="password"');
    expect(input).toContain('value=""');
    expect(input).toContain(`placeholder="${services[0].key_hint}"`);
    vi.restoreAllMocks();
  });
});
