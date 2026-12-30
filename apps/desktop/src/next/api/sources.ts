import type { DaysSource } from "../days/types";
import { tauriDaysSource } from "../days/source";
import { tauriSettingsSource } from "../settings/source";
import type { SettingsSource } from "../settings/types";
import { tauriModelSource } from "../settings/model/source";
import type { ModelServiceSource } from "../settings/model/types";
import { tauriStatsSource } from "../stats/source";
import type { StatsSource } from "../stats/types";
import { tauriSystemSource } from "../system/source";
import type { SystemSource } from "../system/types";
import { afterWrites, createAutoSync, type AutoSync } from "../sync/autoSync";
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
  /** 系统日历、提醒和它们的权限 */
  system: SystemSource;
  /** 示例数据没有 */
  sync?: AutoSync;
}

const sync = createAutoSync(tauriSettingsSource);

export const tauriSources: AppSources = {
  todo: afterWrites(tauriTodoSource, [
    "createTag", "create", "createBatch", "edit", "setDone", "move", "setDeleted", "setDeletedMany",
    "attachLink", "attachImage", "detach", "reorderAttachment",
  ], sync.noteWrite),
  days: afterWrites(tauriDaysSource, [
    "setOrder", "setHomePicks", "remove", "create", "edit",
  ], sync.noteWrite),
  stats: tauriStatsSource,
  settings: {
    ...afterWrites(tauriSettingsSource, ["saveSyncConfig"], sync.configChanged),
    // 和自动同步排同一队，不会同时跑两次
    syncNow: sync.run,
    onSyncStatus: sync.onStatus,
  },
  model: tauriModelSource,
  // 只列会改 AIOlist 里条目的
  system: afterWrites(tauriSystemSource, [
    "convertEvent", "deleteEvent", "confirmDeletes", "restoreDeleted", "decideMissing", "revertConflict",
    "confirmDays", "disableDays",
  ], sync.noteWrite),
  sync,
};
