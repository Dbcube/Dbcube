# Dockerfile
FROM rust:latest

# Instalar targets solo para Windows y Linux x64 (macOS comentado)
RUN rustup target add \
    x86_64-pc-windows-gnu \
    x86_64-unknown-linux-gnu
    # x86_64-apple-darwin \
    # aarch64-apple-darwin

# Instalar herramientas de cross-compilation
RUN apt-get update && apt-get install -y \
    gcc-mingw-w64-x86-64 \
    zip \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# ========= CACHE DE DEPENDENCIAS OPTIMIZADO =========
# Crear directorio de trabajo temporal para cache
WORKDIR /tmp/cache

# Copiar archivos de dependencias
COPY Cargo.toml ./
COPY src/ ./src/

# Pre-construir dependencias (esto se cachea en Docker layers)
RUN echo "🔄 Pre-cacheando dependencias..." && \
    cargo fetch && \
    cargo build --release --target x86_64-pc-windows-gnu && \
    cargo build --release --target x86_64-unknown-linux-gnu && \
    echo "✅ Dependencias pre-cacheadas"

# Limpiar solo los binarios del proyecto dummy, mantener dependencias compiladas
RUN find target -name "dummy*" -type f -delete && \
    rm -rf src/ Cargo.toml Cargo.lock

# Volver al directorio de trabajo principal y copiar el cache
WORKDIR /app
RUN cp -r /tmp/cache/target ./target 2>/dev/null || true
RUN rm -rf /tmp/cache

# ========= SCRIPT DE COMPILACIÓN =========
COPY build-internal.sh /build-internal.sh
RUN chmod +x /build-internal.sh

ENTRYPOINT ["/build-internal.sh"]