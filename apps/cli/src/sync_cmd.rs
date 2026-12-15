//! 同步命令。令牌只读标准输入，不进入命令行参数或输出结构。
use crate::{actor, util, Out};
use clap::Subcommand;
use dashboard_core::{sync_service as service, CoreError, CoreResult};
use serde_json::json;
use std::io::Read;

#[derive(Subcommand)]
pub enum SyncCmd {
    /// 不带参数时只显示地址与令牌是否已设置
    Config {
        #[arg(long, requires = "token_stdin")]
        url: Option<String>,
        /// 从标准输入读取令牌
        #[arg(long, requires = "url")]
        token_stdin: bool,
    },
    /// 显示待上传数、游标、上次成功时间与上次错误
    Status,
    /// 立即同步一次
    Run,
}

pub(super) fn run(cmd: SyncCmd) -> CoreResult<Out> {
    let c = util::open_conn()?;
    if let SyncCmd::Config { url, .. } = cmd {
        let config = if let Some(url) = url {
            let mut input = String::new();
            std::io::stdin()
                .take(4099)
                .read_to_string(&mut input)
                .map_err(|_| CoreError::Validation("无法读取令牌".into()))?;
            if input.len() > 4098 {
                return Err(CoreError::Validation("令牌过长".into()));
            }
            service::config_set(&c, &url, input.trim_end_matches(['\r', '\n']), actor())?
        } else {
            service::config_get(&c)?
        };
        return Ok(Out {
            text: format!(
                "同步地址 {}，令牌{}",
                config.url.as_deref().unwrap_or("未配置"),
                if config.token_set {
                    "已设置"
                } else {
                    "未设置"
                }
            ),
            data: json!(config),
        });
    }
    let status = if matches!(cmd, SyncCmd::Run) {
        service::run_once(&c, &dashboard_storage::default_data_dir())?
    } else {
        service::status(&c)?
    };
    Ok(Out {
        text: format!(
            "待上传 {}，游标 {}，上次成功 {}，上次错误 {}",
            status.pending_count,
            status.cursor,
            status.last_success_at.as_deref().unwrap_or("无"),
            status.last_error.as_deref().unwrap_or("无")
        ),
        data: json!(status),
    })
}
