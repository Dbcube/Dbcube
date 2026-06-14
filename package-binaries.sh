#!/usr/bin/env bash
#
# package-binaries.sh (schema-engine) — Compila (opcional) y empaqueta el
# schema-engine en ZIPs versionados, listos para subir a
# github.com/Dbcube/binaries/releases.
#
# schema-engine es el motor de migraciones/DDL: parsea .cube, ejecuta
# table:fresh/refresh/alter, seeders, triggers, rollback y pull. NO tiene addon
# napi ni cdylib embebida — es UN binario por plataforma, que el CLI invoca.
#
# CONVENCIÓN: el ejecutable lleva versión en el nombre dentro del ZIP:
#   schema-engine-<ver>-<plat>(.exe)
# (lo resuelve core/Binary.ts → findVersionedBinary). La versión la transporta
# también el nombre del ZIP + el manifest schema-engines.json.
#
# SALIDA:
#   schema-engine/binaries/<ver>/schema-engine-<ver>-<plat>.zip
#
# USO:
#   ./package-binaries.sh v1.1.0              # empaqueta lo ya compilado
#   ./package-binaries.sh v1.1.0 --build      # compila (Docker) y empaqueta
#   ./package-binaries.sh v1.1.0 --build-only # solo compila
#
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"   # carpeta schema-engine/
SRC="$ROOT/binaries"

RED=$'\033[0;31m'; GREEN=$'\033[0;32m'; YELLOW=$'\033[1;33m'; BLUE=$'\033[0;34m'; NC=$'\033[0m'
step()  { echo -e "${BLUE}🔧 $1${NC}"; }
ok()    { echo -e "${GREEN}✅ $1${NC}"; }
warn()  { echo -e "${YELLOW}⚠️  $1${NC}"; }
die()   { echo -e "${RED}❌ $1${NC}" >&2; exit 1; }

# ── Argumentos ───────────────────────────────────────────────────────────────
[ $# -ge 1 ] || die "Falta la versión. Uso: ./package-binaries.sh v1.1.0 [--build|--build-only]"
VERSION="$1"; shift
[[ "$VERSION" == v* ]] || VERSION="v$VERSION"
[[ "$VERSION" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "Versión inválida: '$VERSION' (formato vX.Y.Z)"

DO_BUILD=0; DO_PACK=1
for arg in "$@"; do
    case "$arg" in
        --build)      DO_BUILD=1 ;;
        --build-only) DO_BUILD=1; DO_PACK=0 ;;
        *) die "Argumento inválido: '$arg' (usa --build|--build-only)" ;;
    esac
done

PLATFORMS=(windows-x64 linux-x64 macos-x64 macos-arm64)
OUT="$SRC/$VERSION"

VOL_REG="cargo-registry"; VOL_GIT="cargo-git"
VOL_TGT="schema-cargo-target"; VOL_TGT_DARWIN="schema-cargo-target-darwin"

hostpath() { command -v cygpath >/dev/null 2>&1 && cygpath -m "$1" || echo "$1"; }

# ── Compilación (Docker) ─────────────────────────────────────────────────────
build_schema_engine() {
    local app; app="$(hostpath "$ROOT")"
    command -v docker >/dev/null 2>&1 || die "docker no está disponible para --build"
    step "Compilando schema-engine (4 plataformas)…"

    # Linux x64 (nativo) + Windows x64 (mingw)
    step "  Linux x64 + Windows x64…"
    docker run --rm -v "${app}:/app" -v "${VOL_TGT}:/app/target" \
        -v "${VOL_REG}:/usr/local/cargo/registry" -v "${VOL_GIT}:/usr/local/cargo/git" -w /app rust:latest \
        bash -c "cargo build --release \
            && cp target/release/schema-engine /app/binaries/schema-engine-linux-x64 \
            && rustup target add x86_64-pc-windows-gnu 2>/dev/null; \
            apt-get update -qq && apt-get install -y -qq gcc-mingw-w64-x86-64 >/dev/null 2>&1; \
            cargo build --release --target x86_64-pc-windows-gnu \
            && cp target/x86_64-pc-windows-gnu/release/schema-engine.exe /app/binaries/schema-engine-windows-x64.exe" \
        || die "Build Linux/Windows falló"
    ok "  Linux + Windows listos"

    # macOS x64 + arm64 (cross). Sufijo clang (darwin22.4) depende de la imagen:
    #   docker run --rm joseluisq/rust-linux-darwin-builder:latest bash -c "ls /usr/local/osxcross/target/bin | grep clang$"
    step "  macOS x64 + arm64…"
    docker run --rm -v "${app}:/app" -v "${VOL_TGT_DARWIN}:/app/target" \
        -v "${VOL_REG}:/usr/local/cargo/registry" -v "${VOL_GIT}:/usr/local/cargo/git" -w /app \
        -e CC_x86_64_apple_darwin=x86_64-apple-darwin22.4-clang \
        -e CXX_x86_64_apple_darwin=x86_64-apple-darwin22.4-clang++ \
        -e CARGO_TARGET_X86_64_APPLE_DARWIN_LINKER=x86_64-apple-darwin22.4-clang \
        -e CC_aarch64_apple_darwin=aarch64-apple-darwin22.4-clang \
        -e CXX_aarch64_apple_darwin=aarch64-apple-darwin22.4-clang++ \
        -e CARGO_TARGET_AARCH64_APPLE_DARWIN_LINKER=aarch64-apple-darwin22.4-clang \
        joseluisq/rust-linux-darwin-builder:latest \
        bash -c "rustup target add x86_64-apple-darwin aarch64-apple-darwin 2>/dev/null; \
            cargo build --release --target x86_64-apple-darwin \
            && cp target/x86_64-apple-darwin/release/schema-engine  /app/binaries/schema-engine-macos-x64 \
            && cargo build --release --target aarch64-apple-darwin \
            && cp target/aarch64-apple-darwin/release/schema-engine /app/binaries/schema-engine-macos-arm64" \
        || die "Build macOS falló"
    ok "  macOS x64 + arm64 listos"
    ok "schema-engine compilado (4 plataformas)"
}

# ── Empaquetador portable (zip → 7z → Compress-Archive) ──────────────────────
make_zip() {
    local out_zip="$1" src_dir="$2"
    rm -f "$out_zip"
    if command -v zip >/dev/null 2>&1; then
        ( cd "$src_dir" && zip -q -r - . ) > "$out_zip"
    elif command -v 7z >/dev/null 2>&1; then
        7z a -tzip -bso0 -bsp0 "$out_zip" "$src_dir/"* >/dev/null
    elif command -v powershell.exe >/dev/null 2>&1; then
        powershell.exe -NoProfile -NonInteractive -Command \
            "Compress-Archive -Path '$(hostpath "$src_dir")/*' -DestinationPath '$(hostpath "$out_zip")' -Force" >/dev/null
    else
        die "No encontré herramienta de compresión (zip, 7z ni powershell.exe)"
    fi
    [ -f "$out_zip" ] || die "No se generó el ZIP: $out_zip"
}

package() {
    [ -d "$SRC" ] || die "No existe $SRC"
    step "Empaquetando schema-engine $VERSION → $OUT"
    mkdir -p "$OUT"
    local built=0
    for plat in "${PLATFORMS[@]}"; do
        local binext=""; [[ "$plat" == windows-* ]] && binext=".exe"
        local bin_src="$SRC/schema-engine-${plat}${binext}"
        if [ ! -f "$bin_src" ]; then warn "  falta schema-engine-${plat}${binext} — salto $plat"; continue; fi

        local stage="$OUT/.stage-$plat"; rm -rf "$stage"; mkdir -p "$stage"
        cp "$bin_src" "$stage/schema-engine-${VERSION}-${plat}${binext}"   # ejecutable CON versión
        make_zip "$OUT/schema-engine-${VERSION}-${plat}.zip" "$stage"
        rm -rf "$stage"
        ok "  schema-engine-${VERSION}-${plat}.zip"
        built=$((built+1))
    done
    [ "$built" -gt 0 ] && ok "schema-engine: $built ZIP(s) en $OUT" || warn "nada empaquetado"
}

# ── Ejecución ────────────────────────────────────────────────────────────────
step "DBCube · schema-engine $VERSION  (build=$DO_BUILD pack=$DO_PACK)"
[ "$DO_BUILD" = "1" ] && build_schema_engine
if [ "$DO_PACK" = "1" ]; then
    package
    echo
    ok "Listo. Sube los ZIPs a github.com/Dbcube/binaries/releases y actualiza"
    echo -e "   ${YELLOW}github/binaries/schema-engines.json${NC} (nueva entrada $VERSION de primera)."
fi
