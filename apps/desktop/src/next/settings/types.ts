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

/** 除同步以外的设置项。本机存一份，启动时先用它画；后端也存一份，助手改的是那一份。 */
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
  /** 锁屏的提醒通知上显示标题 */
  reminder_show_title: boolean;
}

export interface SettingsSource {
  syncConfig(): Promise<SyncConfig>;
  /** 后端要求地址和令牌一起存，换其中一个也要把另一个带上 */
  saveSyncConfig(url: string, token: string): Promise<SyncConfig>;
  syncStatus(): Promise<SyncStatus>;
  syncNow(): Promise<SyncStatus>;
  /** 自动同步每次结束后的状态；返回取消订阅 */
  onSyncStatus?(listener: (status: SyncStatus) => void): () => void;
  version(): Promise<string>;
  readPreferences(): Preferences;
  savePreferences(preferences: Preferences): void;
  /** 助手也会改设置：从后端取最新的盖到本机这份上，返回合并后的 */
  pullPreferences(): Promise<Preferences>;
  /** 导出全部数据；不提供时设置页不显示这一行 */
  exportData?(): Promise<void>;
}
