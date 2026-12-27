# 自建 dashboard-sync

在仓库根目录构建。每个令牌对应一个独立空间，同一人的设备共用一个令牌。先在私密终端运行一次生成器，将唯一输出保存到密码管理器。不要把原文写进命令行、代理日志或仓库。

```sh
cargo build --locked --release -p dashboard-sync-server
target/release/dashboard-sync gen-token
```

推荐在服务端只放摘要。用 Bash 的 `read -rs token` 读取原文，再运行 `printf %s "$token" | openssl dgst -sha256`，复制 64 位十六进制摘要到私有的 `sync.toml`，执行 `unset token`。配置示例省略监听地址，默认只监听本机回环的 8787 端口，数据目录默认是当前目录下的 `data`。

```toml
data_dir = "/var/lib/dashboard-sync"
token_sha256 = ["<替换为令牌的 SHA-256 摘要>"]
```

直接运行 `target/release/dashboard-sync --config sync.toml`，确保运行用户能写数据目录。可选的 TOML 字段为 `listen`（数字地址和端口）、`tokens`（原文数组，载入后立即哈希）。环境变量 `DASHBOARD_SYNC_LISTEN`、`DASHBOARD_SYNC_DATA_DIR`、`DASHBOARD_SYNC_TOKENS`（逗号分隔原文，替换全部令牌）优先。用 `curl http://localhost:8787/v1/health` 确认协议为 `sync.protocol/v1`。

## Docker 或 systemd

镜像用 UID 10001 运行。配置文件应允许该用户只读，命名卷持久化数据。先将 LOOPBACK_IPV4 设为本机 IPv4 回环地址，只向本机发布端口。

```sh
docker build -f apps/sync-server/Dockerfile -t dashboard-sync .
docker run -d --name dashboard-sync --restart unless-stopped \
  -p "${LOOPBACK_IPV4:?}:8787:8787" -v dashboard-sync-data:/data \
  -v "$PWD/sync.toml:/sync.toml:ro" dashboard-sync --config /sync.toml
```

也可将二进制放到 `/usr/local/bin`，创建无登录权限的同名用户，保证其可读配置。保存以下内容为 `/etc/systemd/system/dashboard-sync.service` 后运行 `systemctl daemon-reload` 和 `systemctl enable --now dashboard-sync`。

```ini
[Unit]
Description=AIODashboard sync
After=network.target

[Service]
User=dashboard-sync
StateDirectory=dashboard-sync
UMask=0077
ExecStart=/usr/local/bin/dashboard-sync --config /etc/dashboard-sync.toml
Restart=on-failure
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
```

## HTTPS 和备份

服务只讲 HTTP，公网入口必须使用 HTTPS。代理需保留 Authorization，禁用缓存和请求体日志，允许最多 10 MiB 图片，向上游传递 Content-Length。Caddyfile 示例（域名换成自己的）如下。

```caddyfile
sync.example.com {
    reverse_proxy localhost:8787
}
```

或在 Cloudflare Tunnel 中将公开主机名 `sync.example.com` 的服务设为 `http://localhost:8787`，启用 HTTPS 并绕过缓存，源站不开放端口。客户端在 Bash 中执行 `read -rs token`，再执行 `printf %s "$token" | dashboard sync config --url https://sync.example.com --token-stdin` 和 `unset token`。用 `dashboard sync run` 手动同步。本机数据库保存令牌原文，需保护目录权限。

备份前停止服务，复制整个数据目录或命名卷（含 sync.db、WAL 及各空间的图片子目录）和配置，分别加密保管。恢复时停服还原同一批文件和权限，使用原令牌，重启后检查 health 和同步状态。
