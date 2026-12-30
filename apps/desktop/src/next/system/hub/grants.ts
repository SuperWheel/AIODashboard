import type { ExportStatus } from "../exportTypes";
import { pendingText } from "../exportText";
import type { ConnectorDetail, ConnectorSettings } from "../types";
import type { Grant, HubEntry, Phase } from "./types";

/** 连接页和详情要显示的字、开关能不能动，都是纯函数。 */

export const gapsOf = ({ grants }: Pick<HubEntry, "grants">): Grant[] =>
  grants.filter(({ access }) => access !== "granted");

/** 连过的才有详情 */
export const hasDetail = (phase: Phase) => phase === "connected" || phase === "paused";

/** 登记了但还不支持的不给用户看 */
export function groupEntries(entries: readonly HubEntry[]): { connected: HubEntry[]; rest: HubEntry[] } {
  return {
    connected: entries.filter(({ phase }) => phase === "connected"),
    rest: entries.filter(({ phase }) => phase !== "connected" && phase !== "unsupported"),
  };
}

/** 已连接的里面还有几项授权没开：「系统日历 · 读取日历、修改日历」 */
export function gapSummary(entries: readonly HubEntry[]): { count: number; text: string } {
  const short = groupEntries(entries).connected.filter((entry) => gapsOf(entry).length > 0);
  return {
    count: short.reduce((sum, entry) => sum + gapsOf(entry).length, 0),
    text: short.map((entry) => `${entry.name} · ${gapsOf(entry).map(({ name }) => name).join("、")}`).join("、"),
  };
}

/** 设置页那一行的取值 */
export function hubValue(entries: readonly HubEntry[] | null): string {
  if (!entries) return "";
  const { connected, rest } = groupEntries(entries);
  if (connected.length > 0) return `已连接 ${connected.length} 个`;
  const onlyMobile = rest.some(({ phase }) => phase === "mobile_only")
    && !rest.some(({ phase }) => phase === "available" || phase === "paused");
  return onlyMobile ? "只在手机上可用" : "还没有连接";
}

const PHASE_TEXT: Record<Phase, string> = {
  connected: "已连接", paused: "已停用", available: "还没有连接", mobile_only: "仅手机可用", unsupported: "还不支持",
};
export const phaseText = (phase: Phase) => PHASE_TEXT[phase];

/** 授权之外，会影响那句状态的事 */
export interface EntryFacts {
  reselect: boolean;
  /** 等用户决定的事 */
  pending: string;
  /** 没读出来、写不进去 */
  trouble: string;
  /** 「2 分钟前同步过」 */
  synced: string | null;
}
export const NO_FACTS: EntryFacts = { reselect: false, pending: "", trouble: "", synced: null };

export function calendarFacts(
  calendar: ConnectorDetail | null, status: ExportStatus | null, synced: string | null,
): EntryFacts {
  const settings = calendar?.settings;
  let trouble = calendar?.state === "error" ? "系统日历没有读出来" : "";
  if (status?.paused === "disconnected") trouble ||= "原来写的日历不在了，已经暂停写入";
  // 只开了读入特殊日时 state 是 off，读不出来只写在 paused 里
  else if (status?.state === "paused" || status?.state === "error" || status?.paused) trouble ||= "系统日历没有读出来";
  if (settings?.show && settings.calendars.length === 0) trouble ||= "还没选日历，现在读不到日程";
  return {
    reselect: !!settings?.show && settings.needs_reselect,
    pending: status ? pendingText(status) : "",
    trouble, synced,
  };
}

/** 已连接那一行的一句话，只说最要紧的。care：要用户处理 */
export function entryLine(entry: HubEntry, facts: EntryFacts = NO_FACTS): { text: string; care: boolean } {
  const [gap] = gapsOf(entry);
  const care = gap ? `${gap.name}没开，${gap.effect}`
    : facts.reselect ? "手机上的日历有变化，要重新选"
      : facts.pending || facts.trouble || (entry.state === "error" ? "没有读出来" : "");
  return care ? { text: care, care: true } : { text: facts.synced ?? "正常", care: false };
}

export interface ToggleState {
  on: boolean;
  disabled: boolean;
  /** 不能打开的原因 */
  note?: string;
}

/** 详情里四个开关。依赖的授权没开时一律显示为关，不能动 */
export function calendarToggles(
  entry: Pick<HubEntry, "grants">,
  settings: Pick<ConnectorSettings, "show" | "assistant"> | null,
  /** 系统日程现在读得到 */
  readable: boolean,
  /** 写入开着没有，null 是还没读到 */
  writing: boolean | null,
  /** 读入特殊日开着没有，null 是还没读到 */
  days: boolean | null,
): Record<"show" | "write" | "days" | "assistant", ToggleState> {
  const need = (...ids: string[]): ToggleState | null => {
    const gap = ids.map((id) => gapsOf(entry).find((grant) => grant.id === id)).find((grant) => grant);
    return gap ? { on: false, disabled: true, note: `先开启「${gap.name}」才能打开` } : null;
  };
  const show = !!settings?.show;
  const assistant = !!settings?.assistant;
  return {
    show: need("read") ?? { on: show, disabled: !settings },
    write: need("write", "read") ?? { on: writing === true, disabled: writing === null },
    // 后端打开它时读、改两项都要
    days: need("write", "read") ?? { on: days === true, disabled: days === null },
    assistant: need("read") ?? {
      on: assistant,
      // 读不到的时候也要能关掉
      disabled: !settings || (!readable && !assistant),
      ...(!readable && settings && { note: show ? "系统日历能读到以后才能用" : "先打开「在日历里显示系统日程」" }),
    },
  };
}

/** 停用前的说明。只有写入开着时才问 */
export function stopText({ name, written }: Pick<HubEntry, "name" | "written">): string {
  return written > 0
    ? `停用后不再读写${name}。已经写过去的 ${written} 条会留着，提醒改由 AIOlist 弹。`
    : `停用后不再读写${name}，提醒改由 AIOlist 弹。`;
}

/** 断开并清除前的说明。写入关着时后端删不到以前写的，要说清楚 */
export function clearText({ name, phase, written }: Pick<HubEntry, "name" | "phase" | "written">, writing: boolean): string {
  if (writing) {
    const gone = written > 0
      ? `会从${name}里删掉 AIOlist 写过去的 ${written} 条，找不回来。`
      : `会从${name}里删掉 AIOlist 写过去的，找不回来。`;
    return `${gone}你自己建的日程不动，AIOlist 里的都还在。选过的日历也会清掉。`;
  }
  return written > 0
    ? `以前写过去的 ${written} 条会留在${name}里。要一起删掉，先${phase === "paused" ? "重新连接、" : ""}打开「写进${name}」再断开。`
    : `断开后不再读取${name}，选过的日历会清掉。${name}里的日程不动。`;
}
