import type { Failure, ModelOption, ModelService, ModelSettings, ThinkingLevel } from "./types";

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
  incompatible: "接口格式对不上",
  unknown: "没有连上",
};

export type Checked = { ok: true; value: string } | { ok: false; error: string };

/** 没写协议的按 https 补上；带账号、参数的不收，免得密钥混进地址里。 */
export function checkAddress(text: string): Checked {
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
  return { ok: true, value: url.href.replace(/\/+$/, "") };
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

export function currentService(settings: ModelSettings): ModelService | undefined {
  return settings.services.find((s) => s.id === settings.service_id) ?? settings.services[0];
}

/** 设置页三行和搜索里显示的取值。 */
export function describeModel(settings: ModelSettings | null) {
  const service = settings && currentService(settings);
  if (!service) return { service: "", model: "", thinking: "" };
  const name = service.model?.name ?? "还没选";
  return {
    service: service.name,
    model: service.official ? name.replace(/^DeepSeek-/, "") : name,
    thinking:
      service.model?.supports_thinking === false
        ? "模型不支持"
        : (THINKING.find((t) => t.key === settings.thinking)?.name ?? ""),
  };
}

const FOLD_AT = 6;

/** 有的服务会给出上百个模型：先列几个，正在用的那个一定在里面。 */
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
