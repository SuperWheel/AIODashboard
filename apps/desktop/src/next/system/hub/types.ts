import type { Access, ConnectorState } from "../types";

/** 连接管理的命令输出，字段名与 docs/plans/2026-12-30-connection-hub.md 的「界面命令」一致。 */
export type Phase = "connected" | "paused" | "available" | "mobile_only" | "unsupported";

export interface Grant {
  id: string;
  name: string;
  purpose: string;
  /** 没开时的后果 */
  effect: string;
  icon: string;
  /** 没有它就连不上 */
  required: boolean;
  access: Access;
}

export interface HubEntry {
  id: string;
  name: string;
  summary: string;
  phase: Phase;
  state: ConnectorState;
  note: string | null;
  /** 没有应用图标时的字形 */
  glyph: string;
  grants: Grant[];
  /** AIOlist 写进去、现在还有关联的条数 */
  written: number;
}

export interface HubSource {
  hub(): Promise<HubEntry[]>;
  /** 会弹出系统的权限窗口。已经不再弹窗的直接返回 blocked */
  requestConnector(id: string): Promise<HubEntry>;
  connect(id: string): Promise<HubEntry>;
  /** clear：把写出去的和选过的日历一起清掉 */
  stop(id: string, clear: boolean): Promise<HubEntry>;
}
