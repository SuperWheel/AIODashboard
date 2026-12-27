import { getVersion } from "@tauri-apps/api/app";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { readPreferences, savePreferences } from "./preferences";
import type { SettingsSource, SyncConfig, SyncStatus } from "./types";

/** 同步和版本号是真的；其余设置存在本机，导出还没有后端命令。 */
export const tauriSettingsSource: SettingsSource = {
  syncConfig: () => invoke("sync_config_get"),
  saveSyncConfig: (url, token) => invoke("sync_config_set", { url, token }),
  syncStatus: () => invoke("sync_status"),
  syncNow: () => invoke("sync_run"),
  version: getVersion,
  readPreferences,
  savePreferences,
};

/** 在浏览器里看界面用的示例，内容照画板。 */
export function createSampleSettingsSource(now = Date.now()): SettingsSource {
  let config: SyncConfig = { url: "https://sync.example.com", token_set: true };
  let status: SyncStatus = {
    pending_count: 0,
    cursor: 0,
    last_success_at: new Date(now - 2 * 60_000).toISOString(),
    last_error: null,
  };
  return {
    syncConfig: () => Promise.resolve(config),
    saveSyncConfig: (url) => {
      config = { url, token_set: true };
      status = { ...status, last_success_at: null };
      return Promise.resolve(config);
    },
    syncStatus: () => Promise.resolve(status),
    syncNow: async () => {
      await new Promise((done) => setTimeout(done, 600));
      status = { ...status, last_success_at: new Date().toISOString() };
      return status;
    },
    version: () => Promise.resolve("0.0.4"),
    readPreferences,
    savePreferences,
  };
}

export function defaultSettingsSource(): SettingsSource {
  return isTauri() ? tauriSettingsSource : createSampleSettingsSource();
}
