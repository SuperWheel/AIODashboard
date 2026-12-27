import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { currentTime } from "../model/clock";
import { parsePreferences, readPreferences, savePreferences } from "./preferences";
import type { Preferences, SettingsSource, SyncConfig, SyncStatus } from "./types";

/** 只取改过的几项，不把本机可能过时的值写回后端。 */
export function changedPreferences(before: Preferences, after: Preferences): Partial<Preferences> {
  return Object.fromEntries(
    Object.entries(after).filter(([key, value]) => value !== before[key as keyof Preferences]),
  );
}

/** 上一次写入落定之后才读，否则会读到旧值又盖回来 */
let saving: Promise<unknown> = Promise.resolve();
const push = (patch: Partial<Preferences>) => {
  saving = saving.then(() => invoke("preferences_set", { patch })).catch((e) => console.error("[next] 设置没有存到后端", e));
  return saving;
};

/** 导出还没有后端命令。 */
export const tauriSettingsSource: SettingsSource = {
  syncConfig: () => invoke("sync_config_get"),
  saveSyncConfig: (url, token) => invoke("sync_config_set", { url, token }),
  syncStatus: () => invoke("sync_status"),
  syncNow: () => invoke("sync_run"),
  version: getVersion,
  readPreferences,
  savePreferences(next) {
    const patch = changedPreferences(readPreferences(), next);
    savePreferences(next);
    if (Object.keys(patch).length > 0) void push(patch);
  },
  async pullPreferences() {
    await saving;
    const stored = await invoke<Partial<Preferences>>("preferences_get");
    // 第一次：后端还是空的，把本机现有的交给它
    if (Object.keys(stored).length === 0) {
      await push(readPreferences());
      return readPreferences();
    }
    const merged = parsePreferences(JSON.stringify({ ...readPreferences(), ...stored }));
    savePreferences(merged);
    return merged;
  },
};

/** 在浏览器里看界面用的示例，内容照画板。 */
export function createSampleSettingsSource(now = currentTime().getTime()): SettingsSource {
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
      status = { ...status, last_success_at: currentTime().toISOString() };
      return status;
    },
    version: () => Promise.resolve("0.0.4"),
    readPreferences,
    savePreferences,
    pullPreferences: async () => readPreferences(),
  };
}
