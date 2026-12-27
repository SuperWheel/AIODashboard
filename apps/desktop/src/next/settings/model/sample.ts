import { keyStaysValid, thinkingOptions } from "./logic";
import type {
  Failed,
  ModelOption,
  ModelService,
  ModelServiceSource,
  ModelSettings,
  ServiceProbe,
  ThinkingLevel,
} from "./types";

const DOTS = "•".repeat(12);

/** 只露开头三位和末四位；短到遮不住的整把不露。 */
export function maskKey(key: string): string | null {
  return key.length < 16 ? null : `${key.slice(0, 3)}${DOTS}${key.slice(-4)}`;
}

const model = (id: string, levels: ThinkingLevel[] | null, name = id): ModelOption => ({
  id,
  name,
  supports_thinking: !!levels?.length,
  thinking_levels: levels,
  manual: false,
  levels_by_user: false,
  tools_ok: null,
});
const ALL: ThinkingLevel[] = ["low", "high", "max"];

const OFFICIAL = [
  model("deepseek-flash", ALL, "DeepSeek-V4.1-Flash"),
  model("deepseek-v4-pro", ALL, "DeepSeek-V4-Pro"),
].map((m) => ({ ...m, tools_ok: true }));
const GATEWAY = [
  model("deepseek-v4-pro", ALL),
  model("deepseek-flash", ALL),
  model("gateway-reasoner", ["low", "high"]),
  model("gateway-fast", []),
  model("gateway-vision", null),
  model("text-embedding-v2", []),
];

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
      notice_accepted: true,
    },
    {
      id: "custom-1",
      official: false,
      name: "公司网关",
      base_url: "https://llm.example.com/v1",
      key_saved: true,
      key_hint: `sk-${DOTS}7c2e`,
      model: GATEWAY[2],
      models: GATEWAY.slice(0, 4),
      notice_accepted: false,
    },
  ],
  service_id: "official",
  thinking: "low",
});

/** 主机名以这些词开头时，分别演示一种失败。 */
const FAILING_HOSTS: Record<string, Omit<Failed, "ok">> = {
  offline: { failure: "unreachable", http_status: null },
  slow: { failure: "timeout", http_status: null },
  cert: { failure: "certificate", http_status: null },
  redirect: { failure: "redirected", http_status: 302 },
  busy: { failure: "rate_limited", http_status: 429 },
  broken: { failure: "server_error", http_status: 502 },
  nolist: { failure: "incompatible", http_status: 404 },
};

/**
 * 看界面用的示例，不发任何请求。传进来的密钥只用来算遮挡写法，算完就丢，不留在任何地方。
 * 主机名以 FAILING_HOSTS 里的词开头会失败，以 many 开头有 40 个模型，以 empty 开头一个也没有；
 * 密钥以 bad 开头不被接受，以 open 开头能读列表、但试探时才发现无效，以 notool 开头不会调用工具。
 * 试探的结果：名字带 vision 的服务不检查强度参数，仍然未知；编号能被 5 整除的不能对话；其余三档或两档。
 * 选中 gateway-fast 时检查出不会调用工具。
 */
export function createSampleModelSource(delay = 700): ModelServiceSource {
  let settings = initial();
  let nextId = 2;

  const find = (id: string) => {
    const service = settings.services.find((s) => s.id === id);
    if (!service) throw new Error("没有这个服务");
    return service;
  };
  /** 正在用的模型没有当前这一档时，换成不超过它的最高一档，都超过就取最低一档。 */
  const settle = (next: ModelSettings) => {
    const levels = next.services.find((s) => s.id === next.service_id)?.model?.thinking_levels;
    if (levels?.length && !levels.includes(next.thinking)) {
      const usable = thinkingOptions(levels).map((t) => t.key);
      const below = usable.filter((key) => ALL.indexOf(key) < ALL.indexOf(next.thinking));
      next = { ...next, thinking: below[below.length - 1] ?? usable[0] };
    }
    settings = next;
    return settings;
  };
  const patch = (id: string, change: Partial<ModelService>) => {
    find(id);
    return settle({
      ...settings,
      services: settings.services.map((s) => (s.id === id ? { ...s, ...change } : s)),
    });
  };
  const probeFailure = (probe: ServiceProbe): Failed | null => {
    const saved = settings.services.find((s) => s.id === probe.service_id) ?? null;
    // 真后端也要有这一道：已保存的密钥只发往它自己的地址
    const homeless = !probe.key && !keyStaysValid(saved, { ok: true, value: probe.base_url });
    if (homeless || probe.key?.startsWith("bad")) {
      return { ok: false, failure: "key_rejected", http_status: homeless ? null : 401 };
    }
    const host = new URL(probe.base_url).hostname;
    const word = Object.keys(FAILING_HOSTS).find((w) => host.startsWith(w));
    return word ? { ok: false, ...FAILING_HOSTS[word] } : null;
  };
  const tested = (m: ModelOption): ModelOption => {
    if (m.thinking_levels !== null || m.id.includes("vision")) return m;
    const n = Number(m.id.split("-").pop()) || 1;
    if (n % 5 === 0) return { ...m, tools_ok: false };
    return { ...m, thinking_levels: n % 2 ? ALL : ["low", "high"], supports_thinking: true };
  };
  const wait = () => new Promise((resolve) => setTimeout(resolve, delay));

  return {
    sample: true,
    load: async () => settings,
    chooseService: async (id, acceptNotice) => {
      if (!find(id).notice_accepted && !acceptNotice) throw new Error("还没同意把对话发给它");
      patch(id, { notice_accepted: true });
      return settle({ ...settings, service_id: id });
    },
    chooseModel: async (id, modelId) => {
      const known = find(id).models.find((m) => m.id === modelId);
      if (!known) throw new Error("没有这个模型");
      return patch(id, { model: known });
    },
    setThinking: async (thinking) => settle({ ...settings, thinking }),
    setKey: async (id, key) => patch(id, { key_saved: true, key_hint: maskKey(key) }),
    clearKey: async (id) => patch(id, { key_saved: false, key_hint: null }),
    saveService: async (draft) => {
      const { service_id, name, base_url, key, models } = draft;
      const chosen = models.find((m) => m.id === draft.model);
      if (!chosen) throw new Error("至少要留一个模型");
      const fields = {
        name,
        base_url,
        models,
        model: chosen,
        ...(key ? { key_saved: true, key_hint: maskKey(key) } : {}),
      };
      if (service_id) {
        const service = find(service_id);
        if (service.official) throw new Error("官方服务的地址不能改");
        const same = new URL(base_url).origin === new URL(service.base_url).origin;
        if (!key && !(same && service.key_saved)) throw new Error("换了地址，要重新填密钥");
        return patch(service_id, {
          ...fields,
          notice_accepted: same && service.notice_accepted,
        });
      }
      if (!key) throw new Error("先填密钥");
      const added: ModelService = {
        id: `custom-${nextId++}`,
        official: false,
        key_saved: true,
        key_hint: null,
        notice_accepted: false,
        ...fields,
      };
      return settle({ ...settings, services: [...settings.services, added] });
    },
    removeService: async (id) => {
      if (find(id).official) throw new Error("官方服务不能删除");
      return settle({
        ...settings,
        services: settings.services.filter((s) => s.id !== id),
        service_id: settings.service_id === id ? settings.services[0].id : settings.service_id,
      });
    },
    test: async (probe) => {
      await wait();
      return (
        probeFailure(probe) ?? {
          ok: true,
          tools_ok: !probe.key?.startsWith("notool"),
          thinking_levels: ALL,
        }
      );
    },
    listModels: async (probe) => {
      await wait();
      const failed = probeFailure(probe);
      if (failed) return failed;
      const host = new URL(probe.base_url).hostname;
      if (host.startsWith("empty")) return { ok: true, models: [] };
      const models = host.startsWith("many")
        ? Array.from({ length: 40 }, (_, i) => model(`example-${i + 1}`, i % 3 ? null : ALL))
        : GATEWAY;
      return { ok: true, models };
    },
    probeModels: async (probe, modelIds) => {
      await wait();
      await wait();
      const failed = probeFailure(probe);
      if (failed) return failed;
      if (probe.key?.startsWith("open")) {
        return { ok: false, failure: "key_rejected", http_status: 401 };
      }
      const known = new Map(GATEWAY.map((m) => [m.id, m]));
      return { ok: true, models: modelIds.map((id) => tested(known.get(id) ?? model(id, null))) };
    },
    checkModel: async (id, modelId) => {
      await wait();
      const check = (m: ModelOption) =>
        m.id === modelId ? { ...tested(m), tools_ok: m.id !== "gateway-fast" } : m;
      const service = find(id);
      return patch(id, {
        models: service.models.map(check),
        model: service.model && check(service.model),
      });
    },
  };
}

/** 011 的命令接上之前，页面默认用这一份；放在模块里，来回切页面时改动还在。 */
export const sampleModelSource = createSampleModelSource();
