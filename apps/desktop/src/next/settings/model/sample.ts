import { keyStaysValid } from "./logic";
import type {
  Failure,
  ModelOption,
  ModelService,
  ModelServiceSource,
  ModelSettings,
  ServiceProbe,
} from "./types";

const DOTS = "•".repeat(12);

/** 只露开头三位和末四位；短到遮不住的整把不露。 */
export function maskKey(key: string): string | null {
  return key.length < 16 ? null : `${key.slice(0, 3)}${DOTS}${key.slice(-4)}`;
}

// 名称取自设计稿，上线前要和官方核对
const OFFICIAL: ModelOption[] = [
  { id: "deepseek-v4.1-flash", name: "DeepSeek-V4.1-Flash", supports_thinking: true },
  { id: "deepseek-v4-pro", name: "DeepSeek-V4-Pro", supports_thinking: true },
];

const option = (id: string): ModelOption => ({
  id,
  name: id,
  supports_thinking: id.startsWith("deepseek-"),
});
const THIRD_PARTY = ["deepseek-v4.1-flash", "deepseek-v4-pro", "example-lite"].map(option);

const initial = (): ModelSettings => ({
  services: [
    {
      id: "official",
      official: true,
      name: "DeepSeek 官方",
      base_url: "https://api.deepseek.com",
      key_saved: true,
      key_hint: `sk-${DOTS}3f9a`,
      model: OFFICIAL[0],
      models: OFFICIAL,
    },
    {
      id: "custom-1",
      official: false,
      name: "公司网关",
      base_url: "https://llm.example.com/v1",
      key_saved: true,
      key_hint: `sk-${DOTS}8c21`,
      model: THIRD_PARTY[0],
      models: [],
    },
  ],
  service_id: "official",
  thinking: "low",
});

/**
 * 看界面用的示例，不发任何请求。传进来的密钥只用来算遮挡写法，算完就丢，不留在任何地方。
 * 想看失败的样子：主机名以 offline 开头连不上，以 nolist 开头读不到模型列表，以 many 开头有 40 个模型；密钥以 bad 开头不被接受。
 */
export function createSampleModelSource(delay = 700): ModelServiceSource {
  let settings = initial();
  let nextId = 2;

  const done = () => Promise.resolve(settings);
  const find = (id: string) => {
    const service = settings.services.find((s) => s.id === id);
    if (!service) throw new Error("没有这个服务");
    return service;
  };
  const patch = (id: string, change: Partial<ModelService>) => {
    find(id);
    settings = {
      ...settings,
      services: settings.services.map((s) => (s.id === id ? { ...s, ...change } : s)),
    };
    return done();
  };
  const probeFailure = (probe: ServiceProbe): Failure | null => {
    const saved = settings.services.find((s) => s.id === probe.service_id) ?? null;
    // 真后端也要有这一道：已保存的密钥只发往它自己的地址
    if (!probe.key && !keyStaysValid(saved, { ok: true, value: probe.base_url })) {
      return "key_rejected";
    }
    if (new URL(probe.base_url).hostname.startsWith("offline")) return "unreachable";
    return probe.key?.startsWith("bad") ? "key_rejected" : null;
  };
  const wait = () => new Promise((resolve) => setTimeout(resolve, delay));

  return {
    sample: true,
    load: done,
    chooseService: async (id) => {
      find(id);
      settings = { ...settings, service_id: id };
      return settings;
    },
    chooseModel: async (id, modelId) => {
      const known = find(id).models.find((m) => m.id === modelId);
      return patch(id, { model: known ?? option(modelId) });
    },
    setThinking: (thinking) => {
      settings = { ...settings, thinking };
      return done();
    },
    setKey: async (id, key) => patch(id, { key_saved: true, key_hint: maskKey(key) }),
    clearKey: async (id) => patch(id, { key_saved: false, key_hint: null }),
    saveService: async ({ service_id, name, base_url, key, model }) => {
      const fields = {
        name,
        base_url,
        model: model ? option(model) : null,
        ...(key ? { key_saved: true, key_hint: maskKey(key) } : {}),
      };
      if (service_id) {
        const service = find(service_id);
        if (service.official) throw new Error("官方服务的地址不能改");
        if (!key && !keyStaysValid(service, { ok: true, value: base_url })) {
          throw new Error("换了地址，要重新填密钥");
        }
        return patch(service_id, fields);
      }
      const added: ModelService = {
        id: `custom-${nextId++}`,
        official: false,
        key_saved: false,
        key_hint: null,
        models: [],
        ...fields,
      };
      settings = { ...settings, services: [...settings.services, added] };
      return settings;
    },
    removeService: async (id) => {
      if (find(id).official) throw new Error("官方服务不能删除");
      settings = {
        ...settings,
        services: settings.services.filter((s) => s.id !== id),
        service_id: settings.service_id === id ? settings.services[0].id : settings.service_id,
      };
      return settings;
    },
    test: async (probe) => {
      await wait();
      const failure = probeFailure(probe);
      return failure ? { ok: false, failure } : { ok: true };
    },
    listModels: async (probe) => {
      await wait();
      const failure = probeFailure(probe);
      if (failure) return { ok: false, failure };
      const host = new URL(probe.base_url).hostname;
      if (host.startsWith("nolist")) return { ok: false, failure: "incompatible" };
      const models = host.startsWith("many")
        ? Array.from({ length: 40 }, (_, i) => option(`example-${i + 1}`))
        : THIRD_PARTY;
      return { ok: true, models };
    },
  };
}

/** 011 的命令接上之前，页面默认用这一份；放在模块里，来回切页面时改动还在。 */
export const sampleModelSource = createSampleModelSource();
