import type { SyncConfig, SyncStatus } from "./types";

/** 刚刚、2 分钟前、3 小时前；满一天后写几天前。 */
export function timeAgo(iso: string, now: number): string {
  const minutes = Math.floor((now - Date.parse(iso)) / 60_000);
  if (!Number.isFinite(minutes) || minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes} 分钟前`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} 小时前`;
  return `${Math.floor(minutes / 60 / 24)} 天前`;
}

export interface SyncSummary {
  /** 搜索结果里显示的短句 */
  value: string;
  detail: string;
  tone: "ok" | "bad" | "idle";
  ready: boolean;
}

export function describeSync(
  config: SyncConfig | null,
  status: SyncStatus | null,
  now: number,
): SyncSummary {
  if (!config || !status) return { value: "", detail: "正在读取", tone: "idle", ready: false };
  if (!config.url || !config.token_set) {
    return { value: "未设置", detail: "填好服务器和令牌后开始同步", tone: "idle", ready: false };
  }
  if (status.last_error) {
    return { value: "同步失败", detail: status.last_error, tone: "bad", ready: true };
  }
  if (!status.last_success_at) {
    return { value: "未同步", detail: "还没有同步过", tone: "idle", ready: true };
  }
  const waiting = status.pending_count > 0 ? ` · ${status.pending_count} 条待上传` : "";
  return {
    value: "已连接",
    detail: `已连接 · ${timeAgo(status.last_success_at, now)}同步过${waiting}`,
    tone: "ok",
    ready: true,
  };
}

/** 列表里只写主机名；端口不是默认的才带上。 */
export function serverHost(url: string | null): string {
  if (!url) return "未设置";
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}
