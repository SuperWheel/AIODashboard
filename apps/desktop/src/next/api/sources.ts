import type { DaysSource } from "../days/types";
import { tauriDaysSource } from "../days/source";
import { tauriSettingsSource } from "../settings/source";
import type { SettingsSource } from "../settings/types";
import { sampleStatsSource } from "../stats/sample";
import type { StatsSource } from "../stats/types";
import { tauriTodoSource, type TodoSource } from "./source";

/**
 * 整个新外壳用到的数据来源，由 boot.tsx 注入，换后端只改这里。
 * 日历没有自己的来源：它的条目由 todo 换算（calendar/source.ts），特殊日取自 days。
 */
export interface AppSources {
  todo: TodoSource;
  days: DaysSource;
  stats: StatsSource;
  settings: SettingsSource;
}

export const tauriSources: AppSources = {
  todo: tauriTodoSource,
  days: tauriDaysSource,
  // 014 的命令合进来之前仍是示例，页面顶部会写明「示例数据」
  stats: sampleStatsSource,
  settings: tauriSettingsSource,
};
