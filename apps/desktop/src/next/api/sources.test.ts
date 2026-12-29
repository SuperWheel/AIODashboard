import { invoke } from "@tauri-apps/api/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WRITE_DELAY_MS } from "../sync/autoSync";
import { tauriSources as sources } from "./sources";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: vi.fn() }));

const call = vi.mocked(invoke);
const status = { pending_count: 0, cursor: 0, last_success_at: null, last_error: null };
const syncs = () => call.mock.calls.filter(([command]) => command === "sync_run").length;

beforeEach(() => {
  vi.useFakeTimers();
  call.mockReset().mockImplementation(async (command) => {
    if (command === "sync_config_get" || command === "sync_config_set") {
      return { url: "https://sync.example.com", token_set: true };
    }
    return command.startsWith("sync_") ? status : [];
  });
});
afterEach(() => void vi.useRealTimers());

it("读取不触发同步，待办和特殊日的写入会", async () => {
  await sources.todo.dayAgenda("2026-12-29");
  await sources.days.list();
  await vi.advanceTimersByTimeAsync(WRITE_DELAY_MS * 2);
  expect(syncs()).toBe(0);
  await sources.todo.setDone("tdo_a", true);
  await vi.advanceTimersByTimeAsync(WRITE_DELAY_MS);
  expect(syncs()).toBe(1);
  await sources.days.remove(["day_a"]);
  await vi.advanceTimersByTimeAsync(WRITE_DELAY_MS);
  expect(syncs()).toBe(2);
});

it("存好同步设置马上试一次，设置页能收到状态", async () => {
  const seen = vi.fn();
  const stop = sources.settings.onSyncStatus!(seen);
  await sources.settings.saveSyncConfig("https://sync.example.com", "令牌");
  await vi.advanceTimersByTimeAsync(0);
  expect(syncs()).toBe(1);
  expect(seen).toHaveBeenCalledWith(status);
  stop();
});

it("「立即同步」和自动同步不会同时跑", async () => {
  let finish = () => {};
  const usual = call.getMockImplementation()!;
  call.mockImplementation(async (command, args) => {
    if (command === "sync_run") await new Promise<void>((done) => { finish = done; });
    return usual(command, args);
  });
  sources.sync!.poke();
  await vi.advanceTimersByTimeAsync(0);
  const manual = sources.settings.syncNow();
  await vi.advanceTimersByTimeAsync(0);
  expect(syncs()).toBe(1);
  finish();
  await vi.advanceTimersByTimeAsync(0);
  expect(syncs()).toBe(2);
  finish();
  expect(await manual).toEqual(status);
});
