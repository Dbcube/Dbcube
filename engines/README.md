# Dbcube engines

The native core of Dbcube, written in Rust. The TypeScript packages in
[`packages/`](../packages) drive these engines; end users never build them —
`npm install dbcube` downloads a prebuilt binary for their platform.

| Engine | What it does | Artifacts |
|---|---|---|
| [`query-engine`](./query-engine) | Runs queries: DML, raw SQL, transactions, batches. Connection pooling for PostgreSQL (tokio-postgres), MySQL and SQLite (sqlx), MongoDB and Turso/libSQL. | Executable (CLI + TCP daemon), FFI library, Node.js addon (napi) |
| [`schema-engine`](./schema-engine) | Reads `.cube` files and applies them: create/alter tables, migrations with rollback, seeders, triggers, introspection (`pull`). | Executable |

## Build locally

You need a stable Rust toolchain ([rustup](https://rustup.rs)).

```bash
# from the repository root
bun run engines:build

# or one engine at a time
cd engines/query-engine
cargo build --release                       # executable + FFI library
cargo build --release --features node --lib # Node.js addon (napi)
```

The napi build **must** use `--lib`: without it cargo also tries to link the
executable with the `node` feature and fails with
`some extern functions couldn't be found`.

`cargo build --release --features node --lib` writes the addon to
`target/release/` as `libquery_engine.so` (Linux), `libquery_engine.dylib`
(macOS) or `query_engine.dll` (Windows). To use it from a project, copy it into
that project's `.dbcube/bin/` as `query-engine-node-<platform>-<arch>.node`
(for example `query-engine-node-linux-x64.node`). The loader in
[`packages/core`](../packages/core/src/lib/EmbeddedEngine.ts) picks it up by
that fixed name and prefers it over the standalone executable.

## Test

The end-to-end suite in [`tests/e2e`](../tests/e2e) runs the whole stack
(TypeScript packages + engine) against real databases:

```bash
docker compose -f tests/e2e/docker-compose.yml up -d   # PostgreSQL, MySQL, MongoDB
bun run build
cd tests/e2e
node e2e.js sqlite     # or postgres | mysql | mongodb
```

## Release builds

Official binaries are cross-compiled in Docker for Windows x64, Linux x64,
macOS x64 and macOS arm64, then packaged as versioned ZIPs:

```bash
./scripts/package-binaries.sh v2.1.2 all --build
```

See the header of [`scripts/package-binaries.sh`](../scripts/package-binaries.sh)
for the naming convention and the toolchain images. Releases are published to
[Dbcube/binaries](https://github.com/Dbcube/binaries/releases) with
[`scripts/publish-release.sh`](../scripts/publish-release.sh), together with
their SHA-256 checksums.
