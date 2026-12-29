import type { AssistantError } from "./client";

export const MODEL_PAGE = "aiolist://settings/model";
/** 这几种要去「模型服务」才能解决，重试没有用 */
const FIXES = new Map([
  ["no_key", "去填密钥"],
  ["notice_required", "去看说明"],
  ["key_rejected", "去换密钥"],
  ["no_quota", "去看模型服务"],
  ["model_missing", "去换模型"],
  ["model_rejected", "去换模型"],
  ["model_cannot_see_images", "去换模型"],
  ["incompatible", "去看模型服务"],
]);

function isAssistantError(e: unknown): e is AssistantError {
  return typeof e === "object" && e !== null && "code" in e && "message" in e
    && typeof e.message === "string" && e.message !== "";
}

/** 是用户自己停下的，不用提示 */
export function isStopped(e: unknown): boolean {
  return isAssistantError(e) && e.code === "stopped";
}

/** 后端写好的说明；不是后端给的错误（比如命令还没有）一律用 fallback。 */
export function errorText(e: unknown, fallback: string): string {
  return isAssistantError(e) && !(e instanceof Error) ? e.message : fallback;
}

export function sendError(e: unknown) {
  const label = isAssistantError(e) ? FIXES.get(e.code) : undefined;
  return {
    text: errorText(e, "没连上助手。"),
    ...(label && { fix: { label, url: MODEL_PAGE } }),
  };
}
