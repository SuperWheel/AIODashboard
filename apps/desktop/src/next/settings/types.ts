/** 同步命令的输出，字段名与 crates/dashboard-core/src/sync_service.rs 一致。 */
export interface SyncConfig {
  url: string | null;
  token_set: boolean;
}

export interface SyncStatus {
  pending_count: number;
  cursor: number;
  last_success_at: string | null;
  last_error: string | null;
}

export type AccentKey = "green" | "blue" | "amber" | "graphite";
export type ThemeMode = "light" | "dark" | "system";
export type AssistantHost = "server" | "device";

/** 除同步以外的设置项。后端还没有这些字段，先存在本机。 */
export interface Preferences {
  accent: AccentKey;
  theme: ThemeMode;
  /** 长按小球说话 */
  hold_to_talk: boolean;
  assistant_host: AssistantHost;
  /** 0 周一，6 周日 */
  week_start: 0 | 6;
  /** 有顺延的待办时，早上提醒一次 */
  late_reminder: boolean;
}

export interface SettingsSource {
  syncConfig(): Promise<SyncConfig>;
  /** 后端要求地址和令牌一起存，换其中一个也要把另一个带上 */
  saveSyncConfig(url: string, token: string): Promise<SyncConfig>;
  syncStatus(): Promise<SyncStatus>;
  syncNow(): Promise<SyncStatus>;
  version(): Promise<string>;
  readPreferences(): Preferences;
  savePreferences(preferences: Preferences): void;
  /** 导出全部数据；后端没有这个命令时不提供，页面会说明还不能用 */
  exportData?(): Promise<void>;
}
