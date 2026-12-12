#!/bin/bash
# build-internal.sh

BINARY_NAME=$1
if [ -z "$BINARY_NAME" ]; then
    echo "Error: Especifica el nombre del binario"
    echo "Uso: docker run rust-builder <nombre-binario>"
    exit 1
fi

echo "🧹 Limpiando compilaciones anteriores..."
rm -rf binaries/ target/*/release/${BINARY_NAME}*

echo "🔨 Compilando $BINARY_NAME..."
mkdir -p binaries

# Windows x64 (HABILITADO)
echo "📦 Windows x64..."
cargo build --release --target x86_64-pc-windows-gnu
if [ $? -eq 0 ] && [ -f "target/x86_64-pc-windows-gnu/release/${BINARY_NAME}.exe" ]; then
    cp target/x86_64-pc-windows-gnu/release/${BINARY_NAME}.exe binaries/${BINARY_NAME}-windows-x64.exe
    echo "✅ Windows x64 completado"
else
    echo "❌ Error compilando para Windows x64"
fi

# Linux x64 (HABILITADO)
echo "📦 Linux x64..."
cargo build --release --target x86_64-unknown-linux-gnu
if [ $? -eq 0 ] && [ -f "target/x86_64-unknown-linux-gnu/release/${BINARY_NAME}" ]; then
    cp target/x86_64-unknown-linux-gnu/release/${BINARY_NAME} binaries/${BINARY_NAME}-linux-x64
    echo "✅ Linux x64 completado"
else
    echo "❌ Error compilando para Linux x64"
fi

# macOS x64 (COMENTADO - preparado pero no habilitado)
# echo "📦 macOS x64..."
# cargo build --release --target x86_64-apple-darwin
# if [ $? -eq 0 ] && [ -f "target/x86_64-apple-darwin/release/${BINARY_NAME}" ]; then
#     cp target/x86_64-apple-darwin/release/${BINARY_NAME} binaries/${BINARY_NAME}-macos-x64
#     echo "✅ macOS x64 completado"
# else
#     echo "❌ Error compilando para macOS x64"
# fi

# macOS ARM64 (COMENTADO - preparado pero no habilitado)
# echo "📦 macOS ARM64..."
# cargo build --release --target aarch64-apple-darwin
# if [ $? -eq 0 ] && [ -f "target/aarch64-apple-darwin/release/${BINARY_NAME}" ]; then
#     cp target/aarch64-apple-darwin/release/${BINARY_NAME} binaries/${BINARY_NAME}-macos-arm64
#     echo "✅ macOS ARM64 completado"
# else
#     echo "❌ Error compilando para macOS ARM64"
# fi

# Crear ZIPs solo para binarios exitosos
echo "📁 Creando archivos ZIP..."
cd binaries
for file in ${BINARY_NAME}-*; do
    if [ -f "$file" ]; then
        platform_arch=$(echo $file | cut -d'-' -f3-4)
        zip "${BINARY_NAME}-latest-${platform_arch}.zip" "$file"
        echo "✅ ${BINARY_NAME}-latest-${platform_arch}.zip"
    fi
done

echo "🎉 ¡Compilación completada!"
echo "📂 Binarios generados:"
ls -la ${BINARY_NAME}-*