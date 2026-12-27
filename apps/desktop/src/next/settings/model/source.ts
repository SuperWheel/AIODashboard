import { invoke } from "@tauri-apps/api/core";
import type { ModelServiceSource, ModelSettings } from "./types";

/** 官方拿密钥的网页，后端给的常用服务商名单里没有它 */
const OFFICIAL_KEYS = "https://platform.deepseek.com/api_keys";

/** 真实的模型服务命令（011 design 决策 8）。密钥只进不出，这里没有读出密钥的方法。 */
export function createTauriModelSource(): ModelServiceSource {
  /** 常用服务商拿密钥的网页，读到设置时记下来 */
  let keyPages = new Map<string, string | null>();
  const read = async () => {
    const settings = await invoke<ModelSettings>("assistant_settings_get");
    keyPages = new Map(settings.presets.map((p) => [p.id, p.key_url]));
    return settings;
  };
  return {
    load: read,
    chooseService: (serviceId, acceptNotice) => invoke("assistant_provider_use", { serviceId, acceptNotice }),
    chooseModel: (serviceId, modelId) => invoke("assistant_model_set", { serviceId, modelId }),
    setThinking: (level) => invoke("assistant_thinking_set", { level }),
    setKey: (serviceId, key) => invoke("assistant_key_set", { serviceId, key }),
    clearKey: (serviceId) => invoke("assistant_key_clear", { serviceId }),
    saveService: (draft) => invoke("assistant_provider_save", { draft }),
    removeService: (serviceId) => invoke("assistant_provider_delete", { serviceId }),
    test: (probe) => invoke("assistant_provider_test", { probe }),
    listModels: (probe) => invoke("assistant_models_list", { probe }),
    probeModels: (probe, modelIds) => invoke("assistant_models_probe", { probe, modelIds }),
    checkModel: (serviceId, modelId) => invoke("assistant_model_check", { serviceId, modelId }),
    openKeyPage: async (presetId) => {
      const url = presetId === null ? OFFICIAL_KEYS : keyPages.get(presetId);
      if (!url) throw new Error("没有这家服务商的网页");
      await invoke("open_external", { url });
    },
  };
}

export const tauriModelSource = createTauriModelSource();
