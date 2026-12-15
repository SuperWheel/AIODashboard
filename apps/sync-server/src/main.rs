mod config;
mod http;

use config::Config;
use dashboard_core::{blob_store, CoreError};
use dashboard_protocol::sync::*;
use dashboard_storage::sync_server::Store;
use http::{Request, Response, Result};
use std::{net::TcpListener, process::ExitCode};

fn page(query: &str) -> Result<PullRequest> {
    let mut page = PullRequest {
        after: 0,
        limit: DEFAULT_LIMIT,
    };
    for pair in query.split('&').filter(|s| !s.is_empty()) {
        match pair.split_once('=') {
            Some(("after", s)) => page.after = s.parse().map_err(|_| 400u16)?,
            Some(("limit", s)) => {
                page.limit = s.parse::<usize>().map_err(|_| 400u16)?.min(MAX_LIMIT)
            }
            _ => return Err(400),
        }
    }
    if page.after < 0 || page.limit == 0 {
        return Err(400);
    }
    Ok(page)
}

fn upload(store: &Store, space: i64, bytes: &[u8]) -> Result<Response> {
    let batch: UploadRequest<&serde_json::value::RawValue> =
        serde_json::from_slice(bytes).map_err(|_| 400u16)?;
    let mut ops = Vec::with_capacity(batch.ops.len());
    for item in batch.ops {
        if item.get().len() > MAX_OP_BYTES {
            return Err(413);
        }
        let op: SyncOp = serde_json::from_str(item.get()).map_err(|_| 400u16)?;
        if [
            &op.op_id,
            &op.entity_type,
            &op.entity_id,
            &op.device_id,
            &op.hlc.0,
        ]
        .iter()
        .any(|s| s.trim().is_empty() || s.len() > 256)
            || !matches!(op.patch.as_object(),Some(m) if !m.is_empty())
            || op.server_seq.is_some()
        {
            return Err(400);
        }
        ops.push(op);
    }
    let seqs = store.upload(space, &ops).map_err(|_| 500u16)?;
    let acks = ops
        .into_iter()
        .zip(seqs)
        .map(|(op, server_seq)| Ack {
            op_id: op.op_id,
            server_seq,
        })
        .collect();
    Response::json(&UploadResponse { acks })
}

fn route(mut req: Request<'_>, config: &Config, store: &Store) -> Result<Response> {
    let (path, query) = req.target.split_once('?').unwrap_or((req.target, ""));
    if (req.method, path) == ("GET", "/v1/health") {
        return Response::json(&Health {
            version: env!("CARGO_PKG_VERSION").into(),
            protocol: PROTOCOL.into(),
        });
    }
    let hash = req
        .header("Authorization")?
        .and_then(|h| config.authenticate(h))
        .ok_or(401u16)?;
    let space = store.space(&hash).map_err(|_| 500u16)?;
    match (req.method, path) {
        ("POST", "/v1/ops") => upload(store, space, &req.body(MAX_REQUEST_BYTES)?),
        ("GET", "/v1/ops") => {
            let p = page(query)?;
            let ops = store.pull(space, p.after, p.limit).map_err(|_| 500u16)?;
            Response::json(&PullResponse { ops })
        }
        (method, path) => {
            let key = path.strip_prefix("/v1/blobs/").ok_or(404u16)?;
            if !blob_store::valid_hash(key) {
                return Err(400);
            }
            let dir = config.dir.join(space.to_string());
            match method {
                "PUT" => {
                    let bytes = req.body(blob_store::MAX_BYTES as usize)?;
                    let info =
                        blob_store::put_verified(&dir, key, &bytes).map_err(|e| match e {
                            CoreError::Validation(_) => 400u16,
                            _ => 500,
                        })?;
                    store
                        .save_blob(space, key, info.size_bytes, info.mime)
                        .map_err(|_| 500u16)?;
                    Ok(Response {
                        code: 204,
                        mime: info.mime,
                        data: vec![],
                    })
                }
                "GET" | "HEAD" => {
                    let (size, mime) = store.blob(space, key).map_err(|_| 500u16)?.ok_or(404u16)?;
                    let data = blob_store::read(&dir, key).map_err(|_| 404u16)?;
                    let info = blob_store::inspect(&data).map_err(|_| 500u16)?;
                    if info.size_bytes != size || info.mime != mime {
                        return Err(500);
                    }
                    Ok(Response {
                        code: 200,
                        mime: info.mime,
                        data,
                    })
                }
                _ => Err(404),
            }
        }
    }
}

fn run() -> std::result::Result<(), &'static str> {
    if std::env::args_os().nth(1).is_some_and(|s| s == "gen-token") {
        let mut bytes = [0u8; 32];
        getrandom::fill(&mut bytes).map_err(|_| "随机数生成失败")?;
        println!(
            "{}",
            bytes.iter().map(|b| format!("{b:02x}")).collect::<String>()
        );
        return Ok(());
    }
    let config = Config::load()?;
    std::fs::create_dir_all(&config.dir).map_err(|_| "无法创建数据目录")?;
    let stores = (0..4)
        .map(|_| Store::open(&config.dir))
        .collect::<std::result::Result<Vec<_>, _>>()
        .map_err(|_| "无法打开同步库，请检查权限及数据库版本")?;
    let listener = TcpListener::bind(config.listen).map_err(|_| "无法监听")?;
    println!(
        "Listening on {}",
        listener.local_addr().map_err(|_| "无法获取监听地址")?
    );
    let config = &config;
    let listener = &listener;
    std::thread::scope(|scope| {
        for store in stores {
            scope.spawn(move || {
                for stream in listener.incoming().flatten() {
                    let _ = http::serve(stream, |req| route(req, config, &store));
                }
            });
        }
    });
    Ok(())
}
fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("{e}");
            ExitCode::FAILURE
        }
    }
}
