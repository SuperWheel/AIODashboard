import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MotionRoot } from "../../motion";
import { buildCatalog } from "../catalog";
import { searchSettings } from "../match";
import { DEFAULTS } from "../preferences";
import { RadioRow, SegmentBar } from "./choices";
import { Refresh } from "./icons";
import KeySheet from "./KeySheet";
import {
  THINKING,
  applyProbed,
  checkAddress,
  checkKey,
  checkModelName,
  describeModel,
  failureText,
  keyStaysValid,
  levelsText,
  manualModel,
  mergeFetched,
  modelsToProbe,
  outsideModels,
  shortAddress,
  uniqueName,
  visibleModels,
  withLevels,
} from "./logic";
import { createSampleModelSource, maskKey, type SampleCatalog } from "./sample";
import ServiceSheet from "./ServiceSheet";
import type {
  ModelOption,
  ModelService,
  ModelServiceSource,
  ServiceDraft,
  ServiceProbe,
  ThinkingLevel,
} from "./types";

// 静态渲染不执行浏览器布局副作用。
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return { ...react, useLayoutEffect: react.useEffect };
});

const FAKE_KEY = "not-a-real-key-for-tests";
const model = (id: string, levels: ThinkingLevel[] | null = ["low", "high", "max"]): ModelOption => ({
  id,
  name: id,
  supports_thinking: !!levels?.length,
  thinking_levels: levels,
  manual: false,
  levels_by_user: false,
  tools_ok: null,
  context_window: null,
  max_output: null,
});
const ids = (models: ModelOption[]) => models.map((m) => m.id);
const draft: ServiceDraft = {
  service_id: null,
  name: "测试服务",
  base_url: "https://api.example.org/v1",
  protocol: "openai-completions",
  preset: null,
  key: FAKE_KEY,
  models: [model("example-lite", [])],
  model: "example-lite",
};
const probe: ServiceProbe = {
  service_id: null,
  preset: null,
  base_url: draft.base_url,
  protocol: "openai-completions",
  key: FAKE_KEY,
  model: null,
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
    expect(checkAddress("https://llm.example.com/v1/chat/completions/", "openai-completions")).toEqual({
      ok: true, value: "https://llm.example.com/v1",
    });
    for (const bad of ["http://llm.example.com", "ftp://a.example", "https://", "", "有 空格"]) {
      expect(checkAddress(bad).ok, bad).toBe(false);
    }
  });

  it("Anthropic 的地址不含 /v1", () => {
    for (const typed of ["", "/", "/v1", "/v1/", "/v1/messages"]) {
      const checked = checkAddress(`https://a.example.com/proxy${typed}`, "anthropic-messages");
      expect(checked, typed).toEqual({ ok: true, value: "https://a.example.com/proxy" });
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
    Array.from({ length: n }, (_, i) => model(`m${i}`));

  it("太多时先列几个，正在用的一定在里面", () => {
    const models = options(40);
    const folded = visibleModels(models, models[30], false);
    expect([folded.shown.length, folded.total]).toEqual([6, 40]);
    expect(folded.shown).toContain(models[30]);
    expect(visibleModels(models, models[30], true).shown).toHaveLength(40);
    expect(visibleModels(options(7), null, false).shown).toHaveLength(7);
  });

  it("正在用的不在列表里时排在最前", () => {
    const own = model("own", []);
    expect(visibleModels([], own, false).shown).toEqual([own]);
    expect(visibleModels(options(2), own, false).shown.map((m) => m.id)).toEqual(["own", "m0", "m1"]);
  });

  it("三行的取值", async () => {
    const source = make();
    expect(describeModel(await source.load())).toEqual({
      service: "DeepSeek 官方", model: "V4.1-Flash", thinking: "低",
    });
    expect(describeModel(await source.chooseService("custom-1", true))).toEqual({
      service: "公司网关", model: "gateway-reasoner", thinking: "低",
    });
    expect(describeModel(await source.chooseModel("custom-1", "gateway-fast"))).toEqual({
      service: "公司网关", model: "gateway-fast", thinking: "模型不支持",
    });
    await source.saveService({
      ...draft, service_id: "custom-1", base_url: "https://llm.example.com/v1", key: null,
      models: [model("gateway-vision", null)], model: "gateway-vision",
    });
    expect(describeModel(await source.load()).thinking).toBe("未知");
    expect(describeModel(null)).toEqual({ service: "", model: "", thinking: "" });
  });
});

describe("面板里的模型清单", () => {
  it("每行写支持哪几档", () => {
    expect(levelsText(["max", "low", "high"])).toBe("低 · 高 · 最高");
    expect(levelsText(["high", "low"])).toBe("低 · 高");
    expect(levelsText([])).toBe("不支持思考强度");
    expect(levelsText(null)).toBe("强度未知，可以自己设");
  });

  it("手动添加：不收空的、带空格的和重复的", () => {
    const models = [model("a")];
    expect(checkModelName(" b ", models)).toEqual({ ok: true, value: "b" });
    for (const bad of ["", "  ", "b c", "a"]) expect(checkModelName(bad, models).ok, bad).toBe(false);
    expect(manualModel("b", null)).toMatchObject({ manual: true, thinking_levels: null });
    expect(manualModel("b", ["low"])).toMatchObject({ supports_thinking: true, levels_by_user: true });
    // 移除后又填回来的，沿用读到的强度
    expect(manualModel("a", null, models)).toBe(models[0]);
  });

  it("第一次获取：读到的全部放进来，先手动加的留在后面", () => {
    const own = manualModel("own", ["low"]);
    expect(ids(mergeFetched([own], [model("a"), model("b")], false))).toEqual(["a", "b", "own"]);
  });

  it("重新获取：移除过的不回来，手动加的留着，强度按新的", () => {
    const own = manualModel("own", null);
    const fetched = [model("a", ["low"]), model("b"), model("c")];
    const next = mergeFetched([model("a"), own, model("gone")], fetched, false);
    expect(ids(next)).toEqual(["a", "own", "gone"]);
    expect(next[0].thinking_levels).toEqual(["low"]);
    expect(ids(outsideModels(next, fetched))).toEqual(["b", "c"]);
  });

  it("自己设的档位：服务还是给不出强度时保留，给得出时以服务为准", () => {
    const mine = withLevels(model("a", null), ["low", "high"]);
    expect(mergeFetched([mine], [model("a", null)], false)[0].thinking_levels).toEqual(["low", "high"]);
    expect(mergeFetched([mine], [model("a", [])], false)[0].thinking_levels).toEqual([]);
  });

  it("上次试探出来的强度，重新获取时先留着；换了地址就不算数，用户设的除外", () => {
    const tested = { ...model("a", ["low"]), tools_ok: true };
    const mine = withLevels(model("b", null), ["high"]);
    const fetched = [model("a", null), model("b", null)];
    const levels = (replace: boolean) =>
      mergeFetched([tested, mine], fetched, replace).map((m) => [m.thinking_levels, m.tools_ok]);
    expect(levels(false)).toEqual([[["low"], true], [["high"], null]]);
    expect(levels(true)).toEqual([[null, null], [["high"], null]]);
  });

  it("试探没写明强度的前 12 个，不知道的优先，移除过的不试；都写明时试第一个", () => {
    const fetched = [model("known"), ...Array.from({ length: 20 }, (_, i) => model(`m${i}`, null))];
    const models = [withLevels(fetched[1], ["low"]), ...fetched.slice(3)];
    const picked = modelsToProbe(models, fetched);
    expect(picked).toHaveLength(12);
    expect(picked[0]).toBe("m2");
    expect(picked).not.toContain("m1");
    expect(modelsToProbe([model("a"), model("b")], [model("a"), model("b")])).toEqual(["a"]);
  });

  it("试探的结果只更新已有的，试不出来的不动", () => {
    const next = applyProbed(
      [model("a", null), model("b", ["low"]), model("c", null)],
      [model("a", ["high"]), model("b", null), { ...model("c", null), tools_ok: false }, model("x")],
    );
    expect(next.map((m) => m.thinking_levels)).toEqual([["high"], ["low"], null]);
    expect(next[2].tools_ok).toBe(false);
  });

  it("换了地址：整份换成新读到的，手动加的留着", () => {
    const next = mergeFetched([model("old"), manualModel("own", null)], [model("new")], true);
    expect(ids(next)).toEqual(["new", "own"]);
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
    await source.test(probe);
    await source.listModels(probe);
    await source.probeModels(probe, ["a"]);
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
    await source.chooseService(added.id, true);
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
    const moved = { service_id: "custom-1", key: null };
    await expect(source.saveService({ ...draft, ...moved })).rejects.toThrow();
    expect(await source.test({ ...probe, ...moved })).toMatchObject({ failure: "key_rejected" });
    expect((await source.listModels({ ...probe, ...moved })).ok).toBe(false);
  });

  it("保存后只留清单里的模型，清单不能是空的", async () => {
    const source = make();
    const now = await source.saveService({ ...draft, models: [model("a"), model("b")], model: "b" });
    expect(ids(now.services[2].models)).toEqual(["a", "b"]);
    expect(now.services[2].model?.id).toBe("b");
    await expect(source.saveService({ ...draft, models: [] })).rejects.toThrow();
  });

  it("第三方要同意过才能用；换了主机要重新同意，只换路径不用", async () => {
    const source = make();
    await expect(source.chooseService("custom-1", false)).rejects.toThrow();
    expect((await source.load()).service_id).toBe("official");
    await source.chooseService("custom-1", true);
    expect((await source.chooseService("custom-1", false)).service_id).toBe("custom-1");
    const edit = { ...draft, service_id: "custom-1" };
    let now = await source.saveService({ ...edit, base_url: "https://llm.example.com/v2" });
    expect(now.services[1].notice_accepted).toBe(true);
    now = await source.saveService(edit);
    expect(now.services[1].notice_accepted).toBe(false);
  });

  it("新模型没有当前这一档时换成最接近的，不支持或未知时保留", async () => {
    const source = make();
    await source.setThinking("max");
    expect((await source.chooseService("custom-1", true)).thinking).toBe("high");
    expect((await source.chooseModel("custom-1", "gateway-fast")).thinking).toBe("high");
    await source.chooseService("official", false);
    await source.setThinking("low");
    const only = { ...draft, models: [model("deep", ["max"])], model: "deep" };
    const { services } = await source.saveService(only);
    expect((await source.chooseService(services[2].id, true)).thinking).toBe("max");
  });

  it("几种失败，文案带状态码", async () => {
    const source = make();
    const at = (host: string) => source.listModels({ ...probe, base_url: `https://${host}.example.com` });
    expect(await at("offline")).toEqual({
      ok: false, failure: "unreachable", http_status: null,
    });
    expect(await at("redirect")).toMatchObject({ failure: "redirected" });
    expect(await at("cert")).toMatchObject({ failure: "certificate" });
    const busy = await at("busy");
    expect(busy.ok ? "" : failureText(busy)).toBe("请求太频繁，等一会儿再试（429）");
    expect(await source.test({ ...probe, key: "bad-key" })).toMatchObject({ failure: "key_rejected" });
    expect(await source.test({ ...probe, key: "notool-key" })).toMatchObject({ ok: true, tools_ok: false });
  });
});

describe("两步获取和检查", () => {
  it("能读列表但密钥无效的，第 2 步才报出来", async () => {
    const source = make();
    const open = { ...probe, key: "open-example" };
    expect((await source.listModels(open)).ok).toBe(true);
    expect(await source.probeModels(open, ["deepseek-flash"])).toMatchObject({ failure: "key_rejected" });
  });

  it("只返回传入的模型", async () => {
    const list = await make().probeModels(probe, ["gateway-vision", "example-2"]);
    expect(list.ok && list.models.map((m) => [m.id, m.thinking_levels])).toEqual([
      ["gateway-vision", null], ["example-2", ["low", "high"]],
    ]);
  });

  it("换了协议，检查过的工具结果作废，密钥和同意还在", async () => {
    const source = make();
    await source.chooseService("custom-1", true);
    const before = (await source.checkModel("custom-1", "gateway-reasoner")).services[1];
    expect(before.model?.tools_ok).toBe(true);
    const { services } = await source.saveService({
      ...draft, service_id: "custom-1", key: null, base_url: before.base_url,
      protocol: "anthropic-messages", models: before.models, model: "gateway-reasoner",
    });
    expect(services[1]).toMatchObject({ key_saved: true, notice_accepted: true, protocol: "anthropic-messages" });
    expect([services[1].model?.tools_ok, services[1].models[2].tools_ok]).toEqual([null, null]);
  });

  it("检查的结果记在清单和当前模型上", async () => {
    const source = make();
    await source.chooseModel("custom-1", "gateway-fast");
    const { services } = await source.checkModel("custom-1", "gateway-fast");
    expect(services[1].model?.tools_ok).toBe(false);
    expect(services[1].models[3].tools_ok).toBe(false);
    expect(services[1].models[0].tools_ok).toBeNull();
  });
});

describe("模型服务的动效和控件", () => {
  it("面板各自只有一层，关着时不渲染控件", async () => {
    const source = make();
    const settings = await source.load();
    const panel = (open: boolean) => {
      const props = { open, source, session: 1, onClose: () => {} };
      return [
        renderToStaticMarkup(<KeySheet {...props} service={settings.services[0]} apply={(r) => r} />),
        renderToStaticMarkup(
          <ServiceSheet {...props} settings={settings} service={settings.services[1]} apply={(r) => r} />,
        ),
      ];
    };
    expect(panel(false)).toEqual(["", ""]);
    for (const html of panel(true)) {
      expect(html.match(/role="dialog"/g)).toHaveLength(1);
      expect(html).toContain("mo-sheet nxs-panel");
      expect(html).toContain("z-index:45");
      expect(html).toContain('aria-label="关闭"');
      expect(html).toContain('aria-label="保存"');
    }
  });

  it("保留原生单选、24 像素圆点和原来的描边与填充", () => {
    const row = (checked: boolean) => renderToStaticMarkup(
      <RadioRow group="model" checked={checked} title="a" onChoose={() => {}} />,
    );
    expect(row(true)).toMatch(/type="radio"[^>]*checked=""/);
    expect(row(true)).toContain("width:24px;height:24px;border-radius:50%");
    expect(row(true)).toContain("background-color:color-mix(in srgb, var(--ac) 62%, #4a5a66)");
    expect(row(false)).toContain("border-color:#b4bac4");
    expect(row(false)).toContain("border-width:2px");
  });

  it("禁用强度时保留单选值，不给滑块提供定位项", () => {
    const bar = (disabled: boolean) => renderToStaticMarkup(
      <SegmentBar label="思考强度" value="low" disabled={disabled} options={THINKING} onChange={() => {}} />,
    );
    expect(bar(false).match(/data-thumb-key=/g)).toHaveLength(3);
    const disabled = bar(true);
    expect(disabled).not.toContain("data-thumb-key=");
    expect(disabled.match(/<input[^>]*type="radio"[^>]*disabled=""/g)).toHaveLength(3);
    expect(disabled.match(/checked=""/g)).toHaveLength(1);
  });

  it("减少动态效果时停止获取图标旋转", () => {
    const icon = (reduced: boolean) => renderToStaticMarkup(
      <MotionRoot reduced={reduced}><Refresh spinning /></MotionRoot>,
    );
    expect(icon(false)).toContain("animate-spin");
    expect(icon(true)).not.toContain("animate-spin");
  });
});

describe("填密钥的面板", () => {
  it("已保存的密钥只写在占位文字里，输入框是空的", async () => {
    const source = make();
    const { services } = await source.load();
    const html = renderToStaticMarkup(
      <KeySheet open session={1} source={source} service={services[0]} apply={(r) => r} onClose={() => {}} />,
    );
    const input = html.match(/<input[^>]*>/)?.[0] ?? "";
    expect(input).toContain('type="password"');
    expect(input).toContain('value=""');
    expect(input).toContain(`placeholder="${services[0].key_hint}"`);
  });
});

describe("第三方服务的面板", () => {
  const render = async (edit: boolean, catalog?: SampleCatalog, change?: Partial<ModelService>) => {
    const source = createSampleModelSource(0, catalog);
    const settings = await source.load();
    const service = edit ? { ...settings.services[1], ...change } : null;
    const html = renderToStaticMarkup(
      <ServiceSheet
        open
        session={1}
        source={source}
        settings={settings}
        service={service}
        apply={(r) => r}
        onClose={() => {}}
      />,
    );
    return html;
  };
  const button = (html: string, text: string) =>
    html.match(/<button.*?<\/button>/gs)?.find((b) => b.includes(text)) ?? "";

  it("新加时什么都没填：不能获取，也不能保存，没有单独的测试连接", async () => {
    const html = await render(false);
    expect(button(html, "获取可用模型")).toMatch(/disabled=""/);
    expect(button(html, 'aria-label="保存"')).toMatch(/disabled=""/);
    expect(html).toContain("手动添加模型");
    expect(html).not.toContain("测试连接");
  });

  it("编辑时列出保存过的清单，可以重新获取和直接保存", async () => {
    const html = await render(true);
    expect(html).toContain('role="list" aria-label="保留的模型"');
    expect(html.match(/class="mo-flip-item"/g)).toHaveLength(4);
    expect(html.match(/role="listitem"/g)).toHaveLength(4);
    expect(html).toMatch(/4(<!-- -->)? 个/);
    expect(html).not.toContain("添加方式");
    expect(button(html, "重新获取")).not.toMatch(/disabled=""/);
    expect(button(html, 'aria-label="保存"')).not.toMatch(/disabled=""/);
    expect(html).toContain("删除这个服务");
  });

  const one = [{ id: "openai-completions", name: "OpenAI Chat Completions", example: "https://" }];
  const preset = { id: "p", name: "示例服务商", base_url: "https://llm.example.com/v1", protocol: "openai-completions", key_url: null };

  it("有预置服务商时先显示那一页，名单展开，不要求填名称和地址", async () => {
    const html = await render(false);
    expect(html).toMatch(/aria-selected="true"[^>]*>常用服务商/);
    expect(html.match(/role="radio"/g)).toHaveLength(5);
    expect(html).not.toContain("接口地址");
    expect(html).not.toContain(">名称<");
  });

  it("名单为空时没有两页切换，直接是自定义接口", async () => {
    const html = await render(false, { protocols: one, presets: [] });
    expect(html).not.toContain("常用服务商");
    expect(html).toContain("接口地址");
  });

  it("协议只有一项时不可点，有几项时可以展开", async () => {
    expect(button(await render(false, { protocols: one, presets: [] }), "接口协议")).toBe("");
    const two = [...one, { id: "other", name: "Other", example: "https://" }];
    expect(button(await render(false, { protocols: two, presets: [] }), "接口协议")).toContain(
      'aria-expanded="false"',
    );
  });

  it("编辑常用服务商：能改名，不能换成别家，名单里没有这家了就当自定义接口", async () => {
    const html = await render(true, { protocols: one, presets: [preset] }, { preset: "p" });
    expect(html).toContain(">名称<");
    expect(html).toContain("示例服务商");
    expect(html).not.toContain("接口地址");
    expect(button(html, "服务商")).toBe("");
    expect(button(html, 'aria-label="保存"')).not.toMatch(/disabled=""/);
    const gone = await render(true, { protocols: one, presets: [] }, { preset: "p" });
    expect(gone).toContain("接口地址");
  });

  it("同一家加两次，名字后面加数字；协议和服务商跟着保存", async () => {
    const source = make();
    const added = { ...draft, name: "硅基流动", preset: "siliconflow", protocol: "anthropic-messages" };
    const { services } = await source.saveService(added);
    expect(services[2]).toMatchObject({ preset: "siliconflow", protocol: "anthropic-messages" });
    expect(uniqueName("硅基流动", services)).toBe("硅基流动 2");
    expect(uniqueName("别家", services)).toBe("别家");
  });
});
