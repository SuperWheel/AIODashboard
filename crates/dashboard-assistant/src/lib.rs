//! 本机助手。业务规则由 dashboard-core 提供，进程和网络只在这里接入。
pub use dashboard_core::assistant_provider::{
    self as provider, ApiProtocol, Audit, ErrorCode, ModelOption, ModelSettings, ProviderResult,
    Secret, SecretHint, SecretStore, ServiceDraft, ServiceProbe, Settings, SettingsStore,
    ThinkingLevel,
};
mod engine;
mod model;
mod process;
pub use engine::*;
pub use model::*;
pub use process::DshEngine;
