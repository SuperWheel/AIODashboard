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

/** 还没存进后端的几项，写失败或中途退出时留着，下次再存 */
const UNSAVED_KEY = "aio-next-preferences-unsaved";
let unsaved: Partial<Preferences> | null = null;
function readUnsaved(): Partial<Preferences> {
  if (unsaved) return unsaved;
  try {
    unsaved = validPreferences(JSON.parse(localStorage.getItem(UNSAVED_KEY) ?? "{}"));
  } catch {
    unsaved = {};
  }
  return unsaved;
}
function keepUnsaved(patch: Partial<Preferences>): void {
  unsaved = patch;
  try {
    localStorage.setItem(UNSAVED_KEY, JSON.stringify(patch));
  } catch {
    // 只在这次打开期间记得
  }
}

/** 只留认识的键和值 */
function validPreferences(values: unknown): Partial<Preferences> {
  const known = parsePreferences(JSON.stringify(values ?? {}));
  return Object.fromEntries(
    Object.entries(known).filter(([key, value]) => (values as Record<string, unknown> | null)?.[key] === value),
  );
}

let edits = 0;
let saving: Promise<void> = Promise.resolve();
function push(): Promise<void> {
  saving = saving.then(async () => {
    const patch = readUnsaved();
    if (Object.keys(patch).length === 0) return;
    try {
      await invoke("preferences_set", { patch });
      // 存的时候又改过的，留给下一次
      keepUnsaved(
        Object.fromEntries(
          Object.entries(readUnsaved()).filter(([key, value]) => patch[key as keyof Preferences] !== value),
        ),
      );
    } catch (e) {
      console.error("[next] 设置没有存到后端", e);
    }
  });
  return saving;
}

declare const __APP_VERSION__: string | undefined;
/** 构建时写入的四段版本号（如 0.0.3.1）；没有时退回 Tauri 的三段版本号 */
const SHOWN_VERSION = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "";

/** 导出还没有后端命令。 */
export const tauriSettingsSource: SettingsSource = {
  syncConfig: () => invoke("sync_config_get"),
  saveSyncConfig: (url, token) => invoke("sync_config_set", { url, token }),
  syncStatus: () => invoke("sync_status"),
  syncNow: () => invoke("sync_run"),
  version: () => (SHOWN_VERSION ? Promise.resolve(SHOWN_VERSION) : getVersion()),
  readPreferences,
  savePreferences(next) {
    const patch = changedPreferences(readPreferences(), next);
    savePreferences(next);
    if (Object.keys(patch).length === 0) return;
    edits++;
    keepUnsaved({ ...readUnsaved(), ...patch });
    void push();
  },
  async pullPreferences() {
    for (;;) {
      await push();
      const seen = edits;
      const stored = await invoke<Partial<Preferences>>("preferences_get");
      // 读的时候又改了，读到的可能是旧值，重来
      if (seen !== edits) continue;
      // 第一次：后端还是空的，把本机现有的交给它
      if (Object.keys(stored).length === 0) {
        keepUnsaved(readPreferences());
        await push();
        return readPreferences();
      }
      const merged = { ...readPreferences(), ...validPreferences(stored), ...readUnsaved() };
      savePreferences(merged);
      return merged;
    }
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
  // 从本机现有的开始，改动只留在内存里，不碰真实设置
  let preferences = readPreferences();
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
    readPreferences: () => preferences,
    savePreferences: (next) => {
      preferences = next;
    },
    pullPreferences: async () => preferences,
  };
}
