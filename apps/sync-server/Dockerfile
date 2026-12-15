FROM rust:1-trixie AS builder
WORKDIR /build
COPY Cargo.toml Cargo.lock ./
COPY crates/ crates/
COPY apps/cli/ apps/cli/
COPY apps/desktop/src-tauri/Cargo.toml apps/desktop/src-tauri/Cargo.toml
COPY apps/desktop/src-tauri/src/ apps/desktop/src-tauri/src/
COPY apps/sync-server/Cargo.toml apps/sync-server/Cargo.toml
COPY apps/sync-server/src/ apps/sync-server/src/
RUN cargo build --release --locked -p dashboard-sync-server

FROM debian:trixie-slim
RUN mkdir /data && chown 10001:10001 /data
COPY --from=builder /build/target/release/dashboard-sync /usr/local/bin/dashboard-sync
ENV DASHBOARD_SYNC_DATA_DIR=/data DASHBOARD_SYNC_LISTEN=0.0.0.0:8787
USER 10001:10001
EXPOSE 8787
ENTRYPOINT ["/usr/local/bin/dashboard-sync"]
