import type {
  Failed,
  Failure,
  ModelOption,
  ModelService,
  ModelSettings,
  ThinkingLevel,
} from "./types";

export const THINKING: { key: ThinkingLevel; name: string }[] = [
  { key: "low", name: "低" },
  { key: "high", name: "高" },
  { key: "max", name: "最高" },
];

export const FAILURE_TEXT: Record<Failure, string> = {
  key_rejected: "密钥没有被接受",
  unreachable: "连不上这个地址",
  timeout: "等了太久没有回应",
  model_missing: "没有这个模型",
  no_quota: "额度用完了",
  incompatible: "地址不对，或接口格式不兼容",
  rate_limited: "请求太频繁，等一会儿再试",
  redirected: "这个地址会跳转到别处，没有继续连",
  certificate: "证书有问题，没有连接",
  server_error: "服务那边出错了",
  unknown: "没有连上",
};

export function failureText({ failure, http_status }: Failed): string {
  const text = FAILURE_TEXT[failure] ?? FAILURE_TEXT.unknown;
  return http_status ? `${text}（${http_status}）` : text;
}

export type Checked = { ok: true; value: string } | { ok: false; error: string };

/** 从文档里抄地址时常多带的一截。Anthropic 的地址不含 /v1，带上会变成 /v1/v1/messages。 */
const EXTRA_PATH: Record<string, RegExp> = {
  "openai-completions": /\/chat\/completions\/*$/,
  "anthropic-messages": /(\/v1)?(\/messages)?\/*$/,
};

/** 没写 https:// 的补上，按接口协议去掉误带的路径；带账号、参数的不收，免得密钥混进地址里。 */
export function checkAddress(text: string, protocol = ""): Checked {
  const typed = text.trim();
  if (!typed) return { ok: false, error: "先填接口地址" };
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`);
  } catch {
    return { ok: false, error: "地址写得不对" };
  }
  if (url.protocol !== "https:") return { ok: false, error: "地址只接受 https 开头的" };
  if (url.username || url.password || url.search || url.hash) {
    return { ok: false, error: "地址里不要带账号、? 或 #" };
  }
  const href = url.href.replace(EXTRA_PATH[protocol] ?? "", "");
  return { ok: true, value: href.replace(/\/+$/, "") };
}

/** 密钥要放进请求头，只能是不带空格的英文字符。 */
export function checkKey(text: string): Checked {
  const typed = text.trim();
  if (!typed) return { ok: false, error: "先填密钥" };
  if (!/^[\x21-\x7e]+$/.test(typed)) return { ok: false, error: "密钥里不能有空格或中文" };
  return { ok: true, value: typed };
}

/** 换到别的主机后，已保存的密钥不能跟过去，要重新填。 */
export function keyStaysValid(service: ModelService | null, address: Checked): boolean {
  if (!service?.key_saved || !address.ok) return false;
  try {
    return new URL(address.value).origin === new URL(service.base_url).origin;
  } catch {
    return false;
  }
}

/** 列表里不写协议。 */
export function shortAddress(url: string): string {
  return url.replace(/^https:\/\//i, "").replace(/\/+$/, "");
}

/** 同意书里写清楚发给哪个主机。 */
export function serviceHost(service: ModelService): string {
  return shortAddress(service.base_url).split("/")[0];
}

export function currentService(settings: ModelSettings): ModelService | undefined {
  return settings.services.find((s) => s.id === settings.service_id) ?? settings.services[0];
}

/** 「低 · 高」「不支持思考强度」这类说明。 */
export function levelsText(levels: ThinkingLevel[] | null): string {
  if (levels === null) return "强度未知，可以自己设";
  return thinkingOptions(levels).map((t) => t.name).join(" · ") || "不支持思考强度";
}

/** 支持的几档，一律按低到高排。 */
export function thinkingOptions(levels: ThinkingLevel[]) {
  return THINKING.filter((t) => levels.includes(t.key));
}

/** 设置页三行和搜索里显示的取值。 */
export function describeModel(settings: ModelSettings | null) {
  const service = settings && currentService(settings);
  if (!service) return { service: "", model: "", thinking: "" };
  const name = service.model?.name ?? "还没选";
  const levels = service.model?.thinking_levels;
  return {
    service: service.name,
    model: service.official ? name.replace(/^DeepSeek-/, "") : name,
    thinking:
      levels === null
        ? "未知"
        : levels?.length === 0
          ? "模型不支持"
          : (THINKING.find((t) => t.key === settings.thinking)?.name ?? ""),
  };
}

/** 同一家加了两把密钥时名字会撞上，后面加个数字分得清。 */
export function uniqueName(name: string, services: ModelService[]): string {
  const taken = new Set(services.map((s) => s.name));
  let candidate = name;
  for (let n = 2; taken.has(candidate); n++) candidate = `${name} ${n}`;
  return candidate;
}

/** 用户自己填的模型名。 */
export function checkModelName(text: string, models: ModelOption[]): Checked {
  const typed = text.trim();
  if (!typed) return { ok: false, error: "先填模型名" };
  if (/\s/.test(typed)) return { ok: false, error: "模型名里不能有空格" };
  if (models.some((m) => m.id === typed)) return { ok: false, error: "列表里已经有这个模型" };
  return { ok: true, value: typed };
}

/** 手动加一个。填的是这次读到过的、又没自己勾强度时，直接用读到的那个。 */
export function manualModel(
  id: string,
  levels: ThinkingLevel[] | null,
  fetched: ModelOption[] = [],
): ModelOption {
  const known = levels === null && fetched.find((m) => m.id === id);
  if (known) return known;
  const blank: ModelOption = {
    id,
    name: id,
    supports_thinking: false,
    thinking_levels: null,
    manual: true,
    levels_by_user: false,
    tools_ok: null,
    context_window: null,
    max_output: null,
  };
  return withLevels(blank, levels);
}

/** 用户给强度未知的模型设档位；设回 null 等于没设。 */
export function withLevels(model: ModelOption, levels: ThinkingLevel[] | null): ModelOption {
  return {
    ...model,
    thinking_levels: levels,
    supports_thinking: !!levels?.length,
    levels_by_user: levels !== null,
  };
}

/**
 * 读得出强度时以读到的为准。读不出时保留用户自己设的；
 * 地址没变的话，上次试探出来的也保留，换了地址就不算数了。
 */
function refresh(
  mine: ModelOption | undefined,
  fetched: ModelOption,
  sameAddress: boolean,
): ModelOption {
  if (!mine) return fetched;
  const tools_ok = fetched.tools_ok ?? (sameAddress ? mine.tools_ok : null);
  const keep =
    fetched.thinking_levels === null &&
    mine.thinking_levels !== null &&
    (mine.levels_by_user || sameAddress);
  if (!keep) return { ...fetched, tools_ok };
  const { thinking_levels, supports_thinking, levels_by_user } = mine;
  return { ...fetched, tools_ok, thinking_levels, supports_thinking, levels_by_user };
}

/**
 * 把获取到的模型并进清单。
 * - 第一次获取，或者换了地址：读到的全部放进来，手动加的留在后面。
 * - 重新获取：清单里有哪几个不变，只更新各自的强度。用户移除过的不会自己回来，
 *   界面另外提示还有几个不在清单里，可以一次加入。
 */
export function mergeFetched(
  current: ModelOption[],
  fetched: ModelOption[],
  replace: boolean,
): ModelOption[] {
  const mine = new Map(current.map((m) => [m.id, m]));
  const read = new Map(fetched.map((m) => [m.id, refresh(mine.get(m.id), m, !replace)]));
  if (replace || current.every((m) => m.manual)) {
    return [...read.values(), ...current.filter((m) => m.manual && !read.has(m.id))];
  }
  return current.map((m) => read.get(m.id) ?? m);
}

/** 试探的结果只用来更新已有的，不增不减。 */
export function applyProbed(models: ModelOption[], probed: ModelOption[]): ModelOption[] {
  const results = new Map(probed.map((m) => [m.id, m]));
  return models.map((m) => {
    const result = results.get(m.id);
    return result ? refresh(m, result, true) : m;
  });
}

const PROBE_LIMIT = 12;

/**
 * 试探哪几个：服务没写明强度、又在清单里的，完全不知道的排前面。
 * 一个都没有时也试第一个，因为有的服务不带密钥也能读列表，要靠它确认密钥有效。
 */
export function modelsToProbe(models: ModelOption[], fetched: ModelOption[]): string[] {
  const silent = new Set(fetched.filter((m) => m.thinking_levels === null).map((m) => m.id));
  const waiting = models.filter((m) => silent.has(m.id));
  const ordered = [
    ...waiting.filter((m) => m.thinking_levels === null),
    ...waiting.filter((m) => m.thinking_levels !== null),
  ];
  const chosen = ordered.length > 0 ? ordered.slice(0, PROBE_LIMIT) : fetched.slice(0, 1);
  return chosen.map((m) => m.id);
}

/** 读到了、但不在清单里的。 */
export function outsideModels(current: ModelOption[], fetched: ModelOption[]): ModelOption[] {
  return fetched.filter((f) => !current.some((m) => m.id === f.id));
}

const FOLD_AT = 6;

/** 留下的模型很多时先列几个，正在用的那个一定在里面。 */
export function visibleModels(models: ModelOption[], chosen: ModelOption | null, all: boolean) {
  const list =
    chosen && !models.some((m) => m.id === chosen.id) ? [chosen, ...models] : models;
  if (all || list.length <= FOLD_AT + 1) return { shown: list, total: list.length };
  const head = list.slice(0, FOLD_AT);
  if (chosen && !head.some((m) => m.id === chosen.id)) {
    head[FOLD_AT - 1] = list.find((m) => m.id === chosen.id) ?? head[FOLD_AT - 1];
  }
  return { shown: head, total: list.length };
}
