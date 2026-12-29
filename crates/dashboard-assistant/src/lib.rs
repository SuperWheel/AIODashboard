//! 本机助手。业务规则由 dashboard-core 提供，进程和网络只在这里接入。
pub use dashboard_core::actions::action_label;
pub use dashboard_core::assistant_provider::{
    self as provider, ApiProtocol, AttachmentCapability, Audit, ErrorCode, ModelOption,
    ModelSettings, ProviderResult, Secret, SecretHint, SecretStore, ServiceDraft, ServiceProbe,
    Settings, SettingsStore, ThinkingLevel,
};
mod engine;
mod model;
mod process;
mod process_log;
mod tool_labels;
pub use engine::*;
pub use model::*;
pub use process::DshEngine;
pub use process_log::*;
pub use tool_labels::*;
mod assistant;
mod lazy;
mod prompt;
pub use assistant::*;
pub use lazy::LazyEngine;
#[cfg(any(test, debug_assertions))]
mod memory;
#[cfg(any(test, debug_assertions))]
pub use memory::*;
