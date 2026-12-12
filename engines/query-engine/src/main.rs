//! Binario CLI/daemon: envoltorio fino sobre la librería (ver src/lib.rs).

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    query_engine::engine::cli_main().await
}
