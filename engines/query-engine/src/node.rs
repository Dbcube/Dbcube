//! Addon Node.js (napi-rs) del motor embebido.
//!
//! Misma cdylib que la interfaz C (`ffi.rs`), segunda ventanilla: cuando Node
//! carga el archivo como `.node`, estas funciones aparecen como exports
//! nativos que devuelven Promises.
//!
//! Por qué napi y no koffi para Node:
//! - `async fn` napi corre el future en el runtime tokio del addon y resuelve
//!   la Promise vía threadsafe-function — sin ocupar el threadpool de libuv
//!   ni serializar el marshaling en el hilo principal de JS (el cuello que
//!   limitaba la concurrencia con koffi).
//! - La conversión String↔JsString de napi es nativa del motor V8 (mucho más
//!   barata que decodificar un C-string byte a byte desde JS).
//!
//! Los handles son intercambiables con la interfaz C: ambos comparten el
//! registro de pools de `ffi.rs`.

#![cfg(feature = "node")]

use napi_derive::napi;

use crate::engine;
use crate::ffi;

fn napi_err(msg: impl std::fmt::Display) -> napi::Error {
    napi::Error::from_reason(format!("[error] {}", msg))
}

/// Las filas cruzan la frontera como serde_json::Value: napi (feature
/// serde-json) las materializa DIRECTO como objetos JS — sin string JSON
/// intermedio ni JSON.parse del lado JS. Es la mayor parte del costo fijo
/// que nos separaba de Prisma en micro-queries.
fn data_value(result: engine::QueryResult) -> serde_json::Value {
    serde_json::Value::Array(result.data)
}

/// Abre una conexión con pools calientes. Devuelve el handle (> 0).
/// config_json: mismo formato que dbc_connect (motor, database, host, ...).
#[napi]
pub async fn connect(config_json: String) -> napi::Result<i64> {
    let cfg: serde_json::Value = serde_json::from_str(&config_json)
        .map_err(|e| napi_err(format!("invalid config JSON: {}", e)))?;
    let args = ffi::args_from_config(&cfg).map_err(napi_err)?;
    let pools = engine::SmartDatabasePools::connect(&args)
        .await
        // {:#} expone la cadena completa de causas (context: source: source2),
        // sin esto solo se veía el mensaje superior ("GenericFailure").
        .map_err(|e| napi_err(format!("{:#}", e)))?;
    let handle = ffi::register_pool(pools).map_err(napi_err)?;
    Ok(handle as i64)
}

/// Ejecuta un plan DML. El plan entra como objeto JS (napi lo convierte a
/// serde_json::Value sin texto intermedio) y las filas salen como objetos JS.
#[napi]
pub async fn execute(handle: i64, dml: serde_json::Value, tx_id: Option<String>) -> napi::Result<serde_json::Value> {
    let pools = ffi::lookup_pool(handle as u64)
        .ok_or_else(|| napi_err("invalid connection handle"))?;
    let result = if let Some(tx) = tx_id.as_deref() {
        let motor = engine::motor_name(&pools);
        // El camino transaccional aún consume JSON string (API compartida
        // con la interfaz C); serializar aquí es barato vs. el lock de la TX
        engine::execute_dml_on_transaction(tx, &dml.to_string(), motor).await
    } else {
        engine::execute_dml_value(dml, &pools).await
    };
    result.map(data_value).map_err(napi_err)
}

/// SQL crudo (o command document de MongoDB) con parámetros bindeados.
/// Params entran como array JS nativo; filas salen como objetos JS.
#[napi]
pub async fn raw(handle: i64, query: String, params: Option<Vec<serde_json::Value>>, tx_id: Option<String>) -> napi::Result<serde_json::Value> {
    let params = params.unwrap_or_default();
    let result = if let Some(tx) = tx_id.as_deref() {
        engine::execute_sql_on_transaction(tx, &query, &params).await
    } else {
        let pools = ffi::lookup_pool(handle as u64)
            .ok_or_else(|| napi_err("invalid connection handle"))?;
        engine::execute_raw_query(&pools, &query, &params).await
    };
    result.map(data_value).map_err(napi_err)
}

/// Transacción atómica en un solo cruce: ejecuta todas las operaciones DML
/// dentro de una transacción (begin/commit internos). Devuelve el array de
/// resultados por operación. Cualquier error → rollback total.
#[napi]
pub async fn execute_batch(handle: i64, ops: Vec<serde_json::Value>) -> napi::Result<serde_json::Value> {
    let pools = ffi::lookup_pool(handle as u64)
        .ok_or_else(|| napi_err("invalid connection handle"))?;
    let results = engine::execute_batch_tx(&pools, ops).await.map_err(napi_err)?;
    Ok(serde_json::json!(results))
}

/// Inicia una transacción y devuelve su id.
#[napi]
pub async fn begin(handle: i64) -> napi::Result<String> {
    let pools = ffi::lookup_pool(handle as u64)
        .ok_or_else(|| napi_err("invalid connection handle"))?;
    engine::begin_transaction(&pools).await.map_err(napi_err)
}

#[napi]
pub async fn commit(tx_id: String) -> napi::Result<()> {
    engine::commit_transaction(&tx_id).await.map_err(napi_err)
}

#[napi]
pub async fn rollback(tx_id: String) -> napi::Result<()> {
    engine::rollback_transaction(&tx_id).await.map_err(napi_err)
}

/// Libera los pools del handle.
#[napi]
pub fn disconnect(handle: i64) {
    ffi::unregister_pool(handle as u64);
}
