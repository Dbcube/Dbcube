//! DBCube query engine.
//!
//! Un solo core, dos modos de despliegue:
//! - **Binario** (`src/main.rs`): CLI one-shot y daemon TCP — para compartir
//!   pools entre procesos y para lenguajes sin binding nativo.
//! - **Librería embebida** (`ffi`): cdylib con interfaz C cargada dentro del
//!   proceso de la aplicación (Node vía koffi, Python vía ctypes/cffi, PHP
//!   vía FFI, Go vía cgo). Elimina el round-trip TCP+JSON por query.

pub mod engine;
pub mod ffi;
pub mod node;
