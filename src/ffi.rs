//! Interfaz C del motor embebido.
//!
//! Contrato para TODOS los bindings (Node/koffi, Python/ctypes, PHP/FFI, Go/cgo):
//! - Las funciones reciben y devuelven JSON en C-strings UTF-8.
//! - Todo retorno `*mut c_char` es propiedad del caller y DEBE liberarse con
//!   `dbc_free`. Nunca se devuelve NULL: los errores viajan como JSON
//!   `{"status":500,"message":"...","data":null}`.
//! - Los handles de conexión son enteros opacos (> 0). 0 = inválido.
//! - Thread-safe: las funciones pueden llamarse desde cualquier hilo; el
//!   trabajo async corre en un runtime tokio multi-thread interno.

use std::collections::HashMap;
use std::ffi::{CStr, CString};
use std::os::raw::c_char;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

use crate::engine;

lazy_static::lazy_static! {
    static ref RUNTIME: tokio::runtime::Runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .expect("failed to build embedded tokio runtime");

    static ref POOLS: Mutex<HashMap<u64, engine::SmartDatabasePools>> = Mutex::new(HashMap::new());
}

static NEXT_HANDLE: AtomicU64 = AtomicU64::new(1);

// ── registro compartido con el addon napi (src/node.rs) ─────────────────
// Mismos handles para ambas ventanillas: una conexión abierta por C-ABI es
// usable desde napi y viceversa.

pub(crate) fn register_pool(pools: engine::SmartDatabasePools) -> Result<u64, String> {
    let handle = NEXT_HANDLE.fetch_add(1, Ordering::SeqCst);
    POOLS.lock().map_err(|_| "pool registry poisoned".to_string())?.insert(handle, pools);
    Ok(handle)
}

pub(crate) fn lookup_pool(handle: u64) -> Option<engine::SmartDatabasePools> {
    POOLS.lock().ok()?.get(&handle).cloned()
}

pub(crate) fn unregister_pool(handle: u64) {
    if let Ok(mut map) = POOLS.lock() {
        map.remove(&handle);
    }
}

/// Construye Args de conexión desde el JSON de config (compartido por FFI y napi).
pub(crate) fn args_from_config(cfg: &serde_json::Value) -> Result<engine::Args, String> {
    let mut argv: Vec<String> = vec![
        "query-engine".into(),
        "--action".into(), "connect".into(),
        "--id".into(), format!("embedded-{}", std::process::id()),
        "--database-ref".into(), cfg["databaseRef"].as_str().unwrap_or("embedded").to_string(),
        "--motor".into(), cfg["motor"].as_str().unwrap_or("").to_string(),
        "--database".into(), cfg["database"].as_str().unwrap_or("").to_string(),
    ];
    if let Some(host) = cfg["host"].as_str() {
        argv.push("--host".into());
        argv.push(host.to_string());
    }
    if let Some(port) = cfg["port"].as_u64() {
        argv.push("--port".into());
        argv.push(port.to_string());
    }
    if let Some(user) = cfg["user"].as_str() {
        if !user.is_empty() {
            argv.push("--user".into());
            argv.push(user.to_string());
        }
    }
    if let Some(pw) = cfg["password"].as_str() {
        if !pw.is_empty() {
            argv.push("--password".into());
            argv.push(pw.to_string());
        }
    }
    if let Some(url) = cfg["url"].as_str() {
        if !url.is_empty() {
            argv.push("--url".into());
            argv.push(url.to_string());
        }
    }
    if let Some(token) = cfg["authToken"].as_str() {
        if !token.is_empty() {
            argv.push("--auth-token".into());
            argv.push(token.to_string());
        }
    }
    // Pooler en modo transacción: bandera sin valor.
    if cfg["pooler"].as_bool() == Some(true) {
        argv.push("--pooler".into());
    }
    for (json_key, flag) in [
        ("maxConnections", "--max-connections"),
        ("minConnections", "--min-connections"),
        ("acquireTimeoutMs", "--acquire-timeout-ms"),
        ("idleTimeoutMs", "--idle-timeout-ms"),
        ("sessionIdleTimeoutMs", "--session-idle-timeout-ms"),
    ] {
        if let Some(v) = cfg[json_key].as_u64() {
            argv.push(flag.into());
            argv.push(v.to_string());
        }
    }
    <engine::Args as clap::Parser>::try_parse_from(&argv)
        .map_err(|e| format!("invalid connect config: {}", e))
}

// ── helpers ──────────────────────────────────────────────────────────────

fn to_cstring(value: serde_json::Value) -> *mut c_char {
    let s = value.to_string();
    // CString no admite NUL interno; JSON válido no los trae, pero por si acaso
    let s = s.replace('\0', "");
    CString::new(s).map(CString::into_raw).unwrap_or(std::ptr::null_mut())
}

fn ok_response(data: serde_json::Value) -> *mut c_char {
    to_cstring(serde_json::json!({ "status": 200, "message": "OK", "data": data }))
}

fn err_response(message: &str) -> *mut c_char {
    to_cstring(serde_json::json!({ "status": 500, "message": format!("[error] {}", message), "data": null }))
}

/// Lee un C-string del caller. None si el puntero es NULL o no es UTF-8.
unsafe fn read_str<'a>(ptr: *const c_char) -> Option<&'a str> {
    if ptr.is_null() {
        return None;
    }
    CStr::from_ptr(ptr).to_str().ok()
}

fn get_pool(handle: u64) -> Option<engine::SmartDatabasePools> {
    lookup_pool(handle)
}

/// Envuelve el cuerpo en catch_unwind: un panic cruzando FFI es UB y
/// abortaría el proceso anfitrión (la app del usuario).
fn guarded(f: impl FnOnce() -> *mut c_char + std::panic::UnwindSafe) -> *mut c_char {
    catch_unwind(f).unwrap_or_else(|_| err_response("engine panicked"))
}

// ── API ──────────────────────────────────────────────────────────────────

/// Abre (o crea) una conexión con pools calientes.
/// config_json: {"motor":"postgres","database":"db","host":"..","port":5432,
///               "user":"..","password":"..","maxConnections":10,...}
/// Devuelve {"status":200,"data":{"handle":N}} o error.
#[no_mangle]
pub extern "C" fn dbc_connect(config_json: *const c_char) -> *mut c_char {
    guarded(AssertUnwindSafe(|| {
        let cfg_str = match unsafe { read_str(config_json) } {
            Some(s) => s,
            None => return err_response("config_json is null or not valid UTF-8"),
        };
        let cfg: serde_json::Value = match serde_json::from_str(cfg_str) {
            Ok(v) => v,
            Err(e) => return err_response(&format!("invalid config JSON: {}", e)),
        };

        let args = match args_from_config(&cfg) {
            Ok(a) => a,
            Err(e) => return err_response(&e),
        };

        match RUNTIME.block_on(engine::SmartDatabasePools::connect(&args)) {
            Ok(pools) => match register_pool(pools) {
                Ok(handle) => ok_response(serde_json::json!({ "handle": handle })),
                Err(e) => err_response(&e),
            },
            Err(e) => err_response(&e.to_string()),
        }
    }))
}

/// Ejecuta un plan DML. tx_id es opcional (NULL = sin transacción).
#[no_mangle]
pub extern "C" fn dbc_execute(handle: u64, dml_json: *const c_char, tx_id: *const c_char) -> *mut c_char {
    guarded(AssertUnwindSafe(|| {
        let dml_str = match unsafe { read_str(dml_json) } {
            Some(s) => s,
            None => return err_response("dml_json is null or not valid UTF-8"),
        };
        let tx = unsafe { read_str(tx_id) };
        let pools = match get_pool(handle) {
            Some(p) => p,
            None => return err_response("invalid connection handle"),
        };

        let result = RUNTIME.block_on(async {
            if let Some(tx) = tx {
                let motor = engine::motor_name(&pools);
                engine::execute_dml_on_transaction(tx, dml_str, motor).await
            } else {
                // parse directo string → DMLQuery (sin Value intermedio)
                engine::execute_dml_query(dml_str, &pools).await
            }
        });

        match result {
            Ok(r) => ok_response(serde_json::Value::Array(r.data)),
            Err(e) => err_response(&e.to_string()),
        }
    }))
}

/// SQL crudo (o command document de MongoDB) con parámetros bindeados.
#[no_mangle]
pub extern "C" fn dbc_raw(handle: u64, query: *const c_char, params_json: *const c_char, tx_id: *const c_char) -> *mut c_char {
    guarded(AssertUnwindSafe(|| {
        let sql = match unsafe { read_str(query) } {
            Some(s) if !s.is_empty() => s,
            _ => return err_response("query is null or empty"),
        };
        let params: Vec<serde_json::Value> = match unsafe { read_str(params_json) } {
            Some(s) if !s.is_empty() => match serde_json::from_str(s) {
                Ok(v) => v,
                Err(e) => return err_response(&format!("invalid params JSON: {}", e)),
            },
            _ => Vec::new(),
        };
        let tx = unsafe { read_str(tx_id) };
        let pools = match get_pool(handle) {
            Some(p) => p,
            None => return err_response("invalid connection handle"),
        };

        let result = RUNTIME.block_on(async {
            if let Some(tx) = tx {
                engine::execute_sql_on_transaction(tx, sql, &params).await
            } else {
                engine::execute_raw_query(&pools, sql, &params).await
            }
        });

        match result {
            Ok(r) => ok_response(serde_json::Value::Array(r.data)),
            Err(e) => err_response(&e.to_string()),
        }
    }))
}

/// Transacción atómica en una sola llamada: ops_json es un array JSON de
/// planes DML; begin/commit ocurren dentro. Devuelve {"data":[resultados]}.
#[no_mangle]
pub extern "C" fn dbc_execute_batch(handle: u64, ops_json: *const c_char) -> *mut c_char {
    guarded(AssertUnwindSafe(|| {
        let ops_str = match unsafe { read_str(ops_json) } {
            Some(s) => s,
            None => return err_response("ops_json is null or not valid UTF-8"),
        };
        let ops: Vec<serde_json::Value> = match serde_json::from_str(ops_str) {
            Ok(v) => v,
            Err(e) => return err_response(&format!("invalid ops JSON: {}", e)),
        };
        let pools = match get_pool(handle) {
            Some(p) => p,
            None => return err_response("invalid connection handle"),
        };
        match RUNTIME.block_on(engine::execute_batch_tx(&pools, ops)) {
            Ok(results) => ok_response(serde_json::json!(results)),
            Err(e) => err_response(&e.to_string()),
        }
    }))
}

/// Inicia una transacción. Devuelve {"data":{"tx_id":"..."}}.
#[no_mangle]
pub extern "C" fn dbc_begin(handle: u64) -> *mut c_char {
    guarded(AssertUnwindSafe(|| {
        let pools = match get_pool(handle) {
            Some(p) => p,
            None => return err_response("invalid connection handle"),
        };
        match RUNTIME.block_on(engine::begin_transaction(&pools)) {
            Ok(tx_id) => ok_response(serde_json::json!({ "tx_id": tx_id })),
            Err(e) => err_response(&e.to_string()),
        }
    }))
}

#[no_mangle]
pub extern "C" fn dbc_commit(_handle: u64, tx_id: *const c_char) -> *mut c_char {
    guarded(AssertUnwindSafe(|| {
        let tx = match unsafe { read_str(tx_id) } {
            Some(s) => s,
            None => return err_response("tx_id is null"),
        };
        match RUNTIME.block_on(engine::commit_transaction(tx)) {
            Ok(()) => ok_response(serde_json::Value::Null),
            Err(e) => err_response(&e.to_string()),
        }
    }))
}

#[no_mangle]
pub extern "C" fn dbc_rollback(_handle: u64, tx_id: *const c_char) -> *mut c_char {
    guarded(AssertUnwindSafe(|| {
        let tx = match unsafe { read_str(tx_id) } {
            Some(s) => s,
            None => return err_response("tx_id is null"),
        };
        match RUNTIME.block_on(engine::rollback_transaction(tx)) {
            Ok(()) => ok_response(serde_json::Value::Null),
            Err(e) => err_response(&e.to_string()),
        }
    }))
}

/// Cierra la conexión y libera los pools del handle.
#[no_mangle]
pub extern "C" fn dbc_disconnect(handle: u64) -> *mut c_char {
    guarded(AssertUnwindSafe(|| {
        unregister_pool(handle);
        ok_response(serde_json::Value::Null)
    }))
}

/// Libera un string devuelto por cualquier función de esta interfaz.
#[no_mangle]
pub extern "C" fn dbc_free(ptr: *mut c_char) {
    if !ptr.is_null() {
        unsafe { drop(CString::from_raw(ptr)) };
    }
}
