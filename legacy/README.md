# Legacy

Retired code, kept for history and reference. Nothing here is built, tested or
shipped, and it is not maintained.

| Folder | What it was | Replaced by |
|---|---|---|
| [`sqlite-engine`](./sqlite-engine) | A separate binary that stored Dbcube's internal configuration in SQLite, one process per query. | The [query-engine](../engines/query-engine), which now handles that database too. |
| [`docker-rust-compiler`](./docker-rust-compiler) | Early Docker image to cross-compile the engines. | [`scripts/package-binaries.sh`](../scripts/package-binaries.sh). |
