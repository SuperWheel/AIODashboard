import type { DaysSource } from "../days/types";
import { tauriDaysSource } from "../days/source";
import { tauriSettingsSource } from "../settings/source";
import type { SettingsSource } from "../settings/types";
import { sampleModelSource } from "../settings/model/sample";
import type { ModelServiceSource } from "../settings/model/types";
import { tauriStatsSource } from "../stats/source";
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
  model: ModelServiceSource;
}

export const tauriSources: AppSources = {
  todo: tauriTodoSource,
  days: tauriDaysSource,
  stats: tauriStatsSource,
  settings: tauriSettingsSource,
  // 011 的命令还没做：正式构建里也是示例，子页顶部写明「不会真的连接」，密钥不保留
  model: sampleModelSource,
};
