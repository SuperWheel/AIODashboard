use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{env, fs, net::SocketAddr, path::PathBuf};
use subtle::ConstantTimeEq;

#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct File {
    listen: Option<String>,
    data_dir: Option<PathBuf>,
    tokens: Vec<String>,
    token_sha256: Vec<String>,
}

pub struct Config {
    pub listen: SocketAddr,
    pub dir: PathBuf,
    hashes: Vec<[u8; 32]>,
}

impl Config {
    pub fn load() -> Result<Self, &'static str> {
        let mut f = match env::args_os().skip(1).collect::<Vec<_>>().as_slice() {
            [] => File::default(),
            [flag, path] if flag == "--config" => {
                toml::from_str(&fs::read_to_string(path).map_err(|_| "无法读取配置")?)
                    .map_err(|_| "配置格式错误")?
            }
            _ => return Err("用法 dashboard-sync [--config FILE] | gen-token"),
        };
        let listen = env::var("DASHBOARD_SYNC_LISTEN")
            .ok()
            .or(f.listen)
            .unwrap_or_else(|| "127.0.0.1:8787".into())
            .parse()
            .map_err(|_| "监听地址错误")?;
        let dir = env::var_os("DASHBOARD_SYNC_DATA_DIR")
            .map(PathBuf::from)
            .or(f.data_dir)
            .unwrap_or_else(|| "data".into());
        if let Some(tokens) = env::var_os("DASHBOARD_SYNC_TOKENS") {
            f.tokens = tokens
                .into_string()
                .map_err(|_| "令牌配置错误")?
                .split(',')
                .map(|s| s.trim().to_owned())
                .collect();
            f.token_sha256.clear();
        }
        let mut hashes = Vec::new();
        for token in f.tokens {
            if token.is_empty()
                || token.len() > 4096
                || !token.bytes().all(|b| b.is_ascii_graphic())
            {
                return Err("令牌配置错误");
            }
            hashes.push(Sha256::digest(token).into());
        }
        for hex in f.token_sha256 {
            if hex.len() != 64 || !hex.is_ascii() {
                return Err("令牌摘要格式错误");
            }
            let mut hash = [0; 32];
            for (i, byte) in hash.iter_mut().enumerate() {
                *byte = u8::from_str_radix(&hex[2 * i..2 * i + 2], 16)
                    .map_err(|_| "令牌摘要格式错误")?;
            }
            hashes.push(hash);
        }
        if hashes.is_empty() {
            return Err("请配置访问令牌");
        }
        Ok(Self {
            listen,
            dir,
            hashes,
        })
    }

    pub fn authenticate(&self, header: &str) -> Option<[u8; 32]> {
        let token = header.strip_prefix("Bearer ")?;
        let hash: [u8; 32] = Sha256::digest(token).into();
        let mut found = subtle::Choice::from(0);
        for expected in &self.hashes {
            found |= expected.ct_eq(&hash);
        }
        bool::from(found).then_some(hash)
    }
}
