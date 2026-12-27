/**
 * 「模型服务」的数据接口。真实命令由 011 提供，字段到时再对；字段名先按 Rust serde 的习惯用 snake_case。
 *
 * 密钥只进不出：界面能设置、清除、看是否已保存，这里没有、也不要加读出密钥的方法。
 */
export type ThinkingLevel = "low" | "high" | "max";

export interface ModelOption {
  id: string;
  name: string;
  /** 能不能调思考强度，由后端判断 */
  supports_thinking: boolean;
}

export interface ModelService {
  id: string;
  /** DeepSeek 官方：地址固定，不能改名，也不能删除 */
  official: boolean;
  name: string;
  base_url: string;
  key_saved: boolean;
  /** 后端遮挡好的写法，只含开头和末四位；密钥太短时为 null */
  key_hint: string | null;
  /** 这个服务当前用的模型，每个服务各记各的；还没选时为 null */
  model: ModelOption | null;
  /** 官方给固定的几个；第三方给空数组，由界面调 listModels 去读 */
  models: ModelOption[];
}

export interface ModelSettings {
  /** 官方固定在第一项 */
  services: ModelService[];
  /** 正在用的服务 */
  service_id: string;
  thinking: ThinkingLevel;
}

/** 测试连接、读模型列表时用面板里正在填的内容，不必先保存。 */
export interface ServiceProbe {
  /** 新加的服务还没有 id */
  service_id: string | null;
  base_url: string;
  /**
   * null 表示用 service_id 已保存的那把。
   * 这时地址必须和保存的同源，否则后端要拒绝：已保存的密钥不能发往别的地址。
   */
  key: string | null;
  model: string | null;
}

export interface ServiceDraft extends ServiceProbe {
  name: string;
}

/** 只给原因代码，不给服务返回的原文：原文里可能带着密钥的末几位。 */
export type Failure =
  | "key_rejected"
  | "unreachable"
  | "timeout"
  | "model_missing"
  | "no_quota"
  | "incompatible"
  | "unknown";

export type TestResult = { ok: true } | { ok: false; failure: Failure };
export type ModelList = { ok: true; models: ModelOption[] } | { ok: false; failure: Failure };

/** 会改动内容的方法都返回改完之后的全部设置。 */
export interface ModelServiceSource {
  /** 示例实现为 true，子页顶部会写明 */
  readonly sample?: boolean;
  load(): Promise<ModelSettings>;
  chooseService(id: string): Promise<ModelSettings>;
  chooseModel(serviceId: string, modelId: string): Promise<ModelSettings>;
  setThinking(level: ThinkingLevel): Promise<ModelSettings>;
  setKey(serviceId: string, key: string): Promise<ModelSettings>;
  clearKey(serviceId: string): Promise<ModelSettings>;
  /** service_id 为 null 是新加，否则是修改；修改时 key 为 null 表示不换密钥 */
  saveService(draft: ServiceDraft): Promise<ModelSettings>;
  /** 连同密钥一起删；删的是正在用的那个时，改回官方 */
  removeService(id: string): Promise<ModelSettings>;
  test(probe: ServiceProbe): Promise<TestResult>;
  listModels(probe: ServiceProbe): Promise<ModelList>;
  /** 用系统浏览器打开拿密钥的网页；不提供时界面只写去哪里拿 */
  openKeyPage?(): Promise<void>;
}
