fn main() {
    // Solo cuando se compila el addon Node (--features node): napi-build
    // configura el linker para resolver los símbolos de Node en runtime
    // (delay-load en Windows, dynamic_lookup en macOS).
    if std::env::var("CARGO_FEATURE_NODE").is_ok() {
        napi_build::setup();
    }
}
