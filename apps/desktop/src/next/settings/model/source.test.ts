import { invoke } from "@tauri-apps/api/core";
import { beforeEach, expect, it, vi } from "vitest";
import { createTauriModelSource } from "./source";
import type { ServiceDraft, ServiceProbe } from "./types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const call = vi.mocked(invoke);
beforeEach(() => void call.mockReset());

it("每个方法对上命令名和参数名", async () => {
  call.mockResolvedValue({ presets: [] });
  const source = createTauriModelSource();
  const probe = { service_id: "a" } as ServiceProbe;
  const draft = { name: "网关" } as ServiceDraft;
  await source.load();
  await source.chooseService("a", true);
  await source.chooseModel("a", "m");
  await source.setThinking("high");
  await source.setKey("a", "test-key");
  await source.clearKey("a");
  await source.saveService(draft);
  await source.removeService("a");
  await source.test(probe);
  await source.listModels(probe);
  await source.probeModels(probe, ["m"]);
  await source.checkModel("a", "m");
  expect(call.mock.calls).toEqual([
    ["assistant_settings_get"],
    ["assistant_provider_use", { serviceId: "a", acceptNotice: true }],
    ["assistant_model_set", { serviceId: "a", modelId: "m" }],
    ["assistant_thinking_set", { level: "high" }],
    ["assistant_key_set", { serviceId: "a", key: "test-key" }],
    ["assistant_key_clear", { serviceId: "a" }],
    ["assistant_provider_save", { draft }],
    ["assistant_provider_delete", { serviceId: "a" }],
    ["assistant_provider_test", { probe }],
    ["assistant_models_list", { probe }],
    ["assistant_models_probe", { probe, modelIds: ["m"] }],
    ["assistant_model_check", { serviceId: "a", modelId: "m" }],
  ]);
  expect(source.sample).toBeUndefined();
});

it("拿密钥的网页：官方固定，常用服务商用后端给的，没有就报错", async () => {
  const source = createTauriModelSource();
  call.mockResolvedValue({ presets: [{ id: "kimi", key_url: "https://keys.example.com" }, { id: "ark", key_url: null }] });
  await source.load();
  call.mockClear();
  await source.openKeyPage!(null);
  await source.openKeyPage!("kimi");
  expect(call.mock.calls).toEqual([
    ["open_external", { url: "https://platform.deepseek.com/api_keys" }],
    ["open_external", { url: "https://keys.example.com" }],
  ]);
  await expect(source.openKeyPage!("ark")).rejects.toThrow();
});
