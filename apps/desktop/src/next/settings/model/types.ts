/**
 * 「模型服务」的数据接口，字段对着 011 design 决策 8（a73727a）。
 *
 * 密钥只进不出：界面能设置、清除、看是否已保存，这里没有、也不要加读出密钥的方法。
 */
export type ThinkingLevel = "low" | "high" | "max";

export interface ModelOption {
  id: string;
  name: string;
  /** 至少有一档确定可用。界面只看 thinking_levels，这一项是后端给的结论 */
  supports_thinking: boolean;
  /** 支持哪几档：[] 不支持，null 还不知道 */
  thinking_levels: ThinkingLevel[] | null;
  /** 用户手动加的，不是从服务读到的 */
  manual: boolean;
  /** 档位是用户自己设的。重新获取仍然读不出强度时要保留 */
  levels_by_user: boolean;
  /** 能不能调用工具：null 还没检查，false 可能出不了待办卡片 */
  tools_ok: boolean | null;
  /** 列表里读到的上下文长度和输出上限。界面不显示，保存时原样带回 */
  context_window: number | null;
  max_output: number | null;
}

/** 接口协议。名单由后端给，只有一项时界面不让选。011 现在把两种协议写死在类型里，还没有这份名单 */
export interface ProtocolOption {
  id: string;
  name: string;
  /** 接口地址还没填时的示例，两种协议的写法不同 */
  example: string;
}

/** 常用服务商：地址和协议已经配好。名单由后端给，空的就不显示那一页 */
export interface ServicePreset {
  id: string;
  name: string;
  base_url: string;
  /** ProtocolOption 的 id */
  protocol: string;
  /** 去哪里拿密钥的网页 */
  key_url: string | null;
}

export interface ModelService {
  id: string;
  /** DeepSeek 官方：地址固定，不能改名，也不能删除 */
  official: boolean;
  name: string;
  base_url: string;
  /** ProtocolOption 的 id；官方固定，给 null */
  protocol: string | null;
  /** 从哪个常用服务商加的；官方和自定义接口为 null */
  preset: string | null;
  key_saved: boolean;
  /** 后端遮挡好的写法，只含开头和末四位；密钥太短时为 null */
  key_hint: string | null;
  /** 这个服务当前用的模型，每个服务各记各的；还没选时为 null */
  model: ModelOption | null;
  /** 官方给固定的几个；第三方给保存下来的清单 */
  models: ModelOption[];
  /** 是否已同意把对话发给它；官方恒为 true，第三方换了域名或端口后变回 false */
  notice_accepted: boolean;
}

export interface ModelSettings {
  /** 官方固定在第一项 */
  services: ModelService[];
  /** 正在用的服务 */
  service_id: string;
  thinking: ThinkingLevel;
  protocols: ProtocolOption[];
  presets: ServicePreset[];
}

/** 测试连接、获取模型配置时用面板里正在填的内容，不必先保存。 */
export interface ServiceProbe {
  /** 新加的服务还没有 id */
  service_id: string | null;
  /** 不为 null 时，后端用自带的地址和协议，不看下面两项 */
  preset: string | null;
  base_url: string;
  /** 官方给 null */
  protocol: string | null;
  /**
   * null 表示用 service_id 已保存的那把。
   * 这时地址必须和保存的同源，否则后端要拒绝：已保存的密钥不能发往别的地址。
   */
  key: string | null;
  model: string | null;
}

export interface ServiceDraft {
  /** null 是新加，否则是修改 */
  service_id: string | null;
  name: string;
  base_url: string;
  protocol: string;
  /** 从哪个常用服务商加的；自定义接口为 null。编辑时不能改成另一家 */
  preset: string | null;
  /** null 表示不换密钥 */
  key: string | null;
  /** 保存后只留这些模型，至少一个 */
  models: ModelOption[];
  /** 保存后用哪个模型，一定在 models 里 */
  model: string;
}

/** 只给原因代码，不给服务返回的原文：原文里可能带着密钥的末几位。 */
export type Failure =
  | "key_rejected"
  | "unreachable"
  | "timeout"
  | "model_missing"
  | "no_quota"
  | "incompatible"
  | "rate_limited"
  | "redirected"
  | "certificate"
  | "server_error"
  | "unknown";

export interface Failed {
  ok: false;
  failure: Failure;
  http_status: number | null;
}
export type TestResult =
  | {
      ok: true;
      /** false 表示能连上，但模型不会调用工具，可能出不了待办卡片 */
      tools_ok: boolean;
      thinking_levels: ThinkingLevel[] | null;
    }
  | Failed;
export type ModelList = { ok: true; models: ModelOption[] } | Failed;

/** 会改动内容的方法都返回改完之后的全部设置。 */
export interface ModelServiceSource {
  /** 示例实现为 true，子页顶部会写明 */
  readonly sample?: boolean;
  load(): Promise<ModelSettings>;
  /** 第三方的 notice_accepted 为 false 时，acceptNotice 必须为 true，否则后端拒绝 */
  chooseService(id: string, acceptNotice: boolean): Promise<ModelSettings>;
  /** 新模型没有当前这一档时，后端换成它支持的、最接近的一档 */
  chooseModel(serviceId: string, modelId: string): Promise<ModelSettings>;
  setThinking(level: ThinkingLevel): Promise<ModelSettings>;
  setKey(serviceId: string, key: string): Promise<ModelSettings>;
  clearKey(serviceId: string): Promise<ModelSettings>;
  saveService(draft: ServiceDraft): Promise<ModelSettings>;
  /** 连同密钥一起删；删的是正在用的那个时，改回官方 */
  removeService(id: string): Promise<ModelSettings>;
  /** 只用于官方 */
  test(probe: ServiceProbe): Promise<TestResult>;
  /** 「获取模型配置」第 1 步：这把密钥能用的全部模型，服务没写明强度的先给 null */
  listModels(probe: ServiceProbe): Promise<ModelList>;
  /** 第 2 步：逐个试探强度，一次最多 12 个，结果只含传入的模型。要十几秒，会花极少的额度 */
  probeModels(probe: ServiceProbe, modelIds: string[]): Promise<ModelList>;
  /** 检查第三方的当前模型能不能调用工具，记住结果。没检查成会抛错，不改设置 */
  checkModel(serviceId: string, modelId: string): Promise<ModelSettings>;
  /** 用系统浏览器打开拿密钥的网页，null 是官方的；不提供时界面只写去哪里拿 */
  openKeyPage?(presetId: string | null): Promise<void>;
}
