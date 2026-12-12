#!/usr/bin/env bash
#
# package-binaries.sh — Compila (opcional) y empaqueta los binarios de Dbcube en
# ZIPs versionados, listos para subir a github.com/Dbcube/binaries/releases.
#
# CONVENCIÓN DE VERSIONADO (importante — no cambiar a la ligera):
#   • El EJECUTABLE  SÍ  lleva versión:  query-engine-<ver>-<plat>(.exe)
#   • El addon napi  NO  lleva versión:  query-engine-node-<plat>.node
#   • Las libs (FFI) NO  llevan versión: query-engine-embedded-<plat>.<so|dll|dylib>
#
#   Motivo: el cargador embebido (core/EmbeddedEngine.ts → findFile) busca el
#   .node/.dll/.so/.dylib por nombre FIJO sin versión. Solo el ejecutable se
#   resuelve por versión (core/Binary.ts → findVersionedBinary). La versión la
#   transporta el nombre del ZIP + el manifest query-engines.json.
#
# BUG CONOCIDO QUE ESTE SCRIPT EVITA:
#   El build del addon napi DEBE llevar `--lib`. Sin él, cargo intenta compilar
#   también el binario con la feature `node` activa y el linker falla:
#   "some `extern` functions couldn't be found" (los símbolos de napi son de
#   Node y no existen para un ejecutable standalone). Con `--lib` solo se compila
#   la cdylib (el .node). Ver build_query_engine().
#
# SALIDA:
#   query-engine/binaries/<ver>/query-engine-<ver>-<plat>.zip   (3 artefactos)
#   schema-engine/binaries/<ver>/schema-engine-<ver>-<plat>.zip (solo binario)
#
# USO:
#   ./package-binaries.sh v1.1.1                  # empaqueta lo ya compilado
#   ./package-binaries.sh v1.1.1 query            # solo query-engine
#   ./package-binaries.sh v1.1.1 schema           # solo schema-engine
#   ./package-binaries.sh v1.1.1 query --build    # compila (Docker) y empaqueta
#   ./package-binaries.sh v1.1.1 all  --build-only# solo compila, no empaqueta
#
set -euo pipefail

# Git Bash (MSYS) reescribe los argumentos que parecen rutas POSIX antes de
# pasarlos al .exe: `docker run -w /app` llegaba como `-w 'C:/Program Files/Git/app'`
# y el daemon lo rechazaba. Desactivamos esa conversión; las rutas del host ya
# se normalizan explícitamente con hostpath()/cygpath.
export MSYS_NO_PATHCONV=1
export MSYS2_ARG_CONV_EXCL='*'

# ── Raíz del repo (este script vive en scripts/, query-engine/ es su hermano) ─
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# ── Colores ──────────────────────────────────────────────────────────────────
RED=$'\033[0;31m'; GREEN=$'\033[0;32m'; YELLOW=$'\033[1;33m'; BLUE=$'\033[0;34m'; NC=$'\033[0m'
step()  { echo -e "${BLUE}🔧 $1${NC}"; }
ok()    { echo -e "${GREEN}✅ $1${NC}"; }
warn()  { echo -e "${YELLOW}⚠️  $1${NC}"; }
die()   { echo -e "${RED}❌ $1${NC}" >&2; exit 1; }

# ── Argumentos ───────────────────────────────────────────────────────────────
[ $# -ge 1 ] || die "Falta la versión. Uso: ./package-binaries.sh v1.1.1 [query|schema|all] [--build|--build-only]"
VERSION="$1"; shift
[[ "$VERSION" == v* ]] || VERSION="v$VERSION"
[[ "$VERSION" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "Versión inválida: '$VERSION' (formato esperado vX.Y.Z)"

WHICH="all"; DO_BUILD=0; DO_PACK=1
for arg in "$@"; do
    case "$arg" in
        all|query|schema) WHICH="$arg" ;;
        --build)          DO_BUILD=1 ;;
        --build-only)     DO_BUILD=1; DO_PACK=0 ;;
        *) die "Argumento inválido: '$arg' (usa: all|query|schema y/o --build|--build-only)" ;;
    esac
done

PLATFORMS=(windows-x64 linux-x64 macos-x64 macos-arm64)

# Volúmenes de cargo (acelera builds repetidos)
VOL_REG="cargo-registry"; VOL_GIT="cargo-git"
VOL_TGT="cargo-target"          # Linux nativo + windows-gnu
VOL_TGT_DARWIN="cargo-target-darwin"
VOL_TGT_XWIN="cargo-target-xwin"   # windows-msvc (napi)
# Toolchain fijo: rust:latest (1.100+) rompe sqlx-postgres 0.7 (fallback del tipo `!`).
RUST_IMAGE="${RUST_IMAGE:-rust:1.96}"

# Convierte una ruta a formato que Docker Desktop (Windows) acepta como bind mount.
hostpath() { command -v cygpath >/dev/null 2>&1 && cygpath -m "$1" || echo "$1"; }

# ─────────────────────────────────────────────────────────────────────────────
# COMPILACIÓN (Docker)
# ─────────────────────────────────────────────────────────────────────────────
build_query_engine() {
    local app; app="$(hostpath "$ROOT/engines/query-engine")"
    command -v docker >/dev/null 2>&1 || die "docker no está disponible para --build"
    step "Compilando query-engine (ciclo 7) — esto tarda varios minutos por plataforma"

    # ── Linux x64 (nativo) ───────────────────────────────────────────────────
    step "  Linux x64…"
    docker run --rm -v "${app}:/app" -v "${VOL_TGT}:/app/target" \
        -v "${VOL_REG}:/usr/local/cargo/registry" -v "${VOL_GIT}:/usr/local/cargo/git" -w /app "${RUST_IMAGE}" \
        bash -c "cargo build --release \
            && cp target/release/query-engine            /app/binaries/query-engine-linux-x64 \
            && cp target/release/libquery_engine.so      /app/binaries/query-engine-embedded-linux-x64.so \
            && cargo build --release --features node --lib \
            && cp target/release/libquery_engine.so      /app/binaries/query-engine-node-linux-x64.node" \
        || die "Build Linux falló"
    ok "  Linux x64 listo"

    # ── macOS x64 + arm64 (cross, darwin builder) ────────────────────────────
    # OJO: el sufijo del clang (darwin22.4) depende de la imagen. Verificar con:
    #   docker run --rm joseluisq/rust-linux-darwin-builder:latest bash -c \
    #     "ls /usr/local/osxcross/target/bin | grep clang$"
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
            && cp target/x86_64-apple-darwin/release/query-engine          /app/binaries/query-engine-macos-x64 \
            && cp target/x86_64-apple-darwin/release/libquery_engine.dylib  /app/binaries/query-engine-embedded-macos-x64.dylib \
            && cargo build --release --features node --lib --target x86_64-apple-darwin \
            && cp target/x86_64-apple-darwin/release/libquery_engine.dylib  /app/binaries/query-engine-node-macos-x64.node \
            && cargo build --release --target aarch64-apple-darwin \
            && cp target/aarch64-apple-darwin/release/query-engine          /app/binaries/query-engine-macos-arm64 \
            && cp target/aarch64-apple-darwin/release/libquery_engine.dylib /app/binaries/query-engine-embedded-macos-arm64.dylib \
            && cargo build --release --features node --lib --target aarch64-apple-darwin \
            && cp target/aarch64-apple-darwin/release/libquery_engine.dylib /app/binaries/query-engine-node-macos-arm64.node" \
        || die "Build macOS falló"
    ok "  macOS x64 + arm64 listo"

    # ── Windows x64 ──────────────────────────────────────────────────────────
    # Dos toolchains: el bin + cdylib embebida con mingw (windows-gnu); el addon
    # napi con cargo-xwin (windows-msvc), porque napi-build NO soporta windows-gnu.
    step "  Windows x64 (bin + cdylib, mingw)…"
    docker run --rm -v "${app}:/app" -v "${VOL_TGT}:/app/target" \
        -v "${VOL_REG}:/usr/local/cargo/registry" -v "${VOL_GIT}:/usr/local/cargo/git" -w /app "${RUST_IMAGE}" \
        bash -c "rustup target add x86_64-pc-windows-gnu 2>/dev/null; \
            apt-get update -qq && apt-get install -y -qq gcc-mingw-w64-x86-64 >/dev/null 2>&1; \
            cargo build --release --target x86_64-pc-windows-gnu \
            && cp target/x86_64-pc-windows-gnu/release/query-engine.exe       /app/binaries/query-engine-windows-x64.exe \
            && cp target/x86_64-pc-windows-gnu/release/query_engine.dll       /app/binaries/query-engine-embedded-windows-x64.dll" \
        || die "Build Windows (mingw) falló"

    step "  Windows x64 (napi addon, cargo-xwin/msvc)…"
    docker run --rm -v "${app}:/app" -v "${VOL_TGT_XWIN}:/app/target" \
        -v "${VOL_REG}:/usr/local/cargo/registry" -v "${VOL_GIT}:/usr/local/cargo/git" -w /app \
        ghcr.io/rust-cross/cargo-xwin \
        bash -c "cargo xwin build --release --features node --lib --target x86_64-pc-windows-msvc \
            && cp target/x86_64-pc-windows-msvc/release/query_engine.dll      /app/binaries/query-engine-node-windows-x64.node" \
        || die "Build Windows (napi) falló"
    ok "  Windows x64 listo"

    ok "query-engine compilado (4 plataformas × 3 artefactos)"
}

build_schema_engine() {
    local app; app="$(hostpath "$ROOT/engines/schema-engine")"
    command -v docker >/dev/null 2>&1 || die "docker no está disponible para --build"
    step "Compilando schema-engine (solo binario por plataforma)…"

    docker run --rm -v "${app}:/app" -v "schema-${VOL_TGT}:/app/target" \
        -v "${VOL_REG}:/usr/local/cargo/registry" -v "${VOL_GIT}:/usr/local/cargo/git" -w /app "${RUST_IMAGE}" \
        bash -c "cargo build --release \
            && cp target/release/schema-engine /app/binaries/schema-engine-linux-x64 \
            && rustup target add x86_64-pc-windows-gnu 2>/dev/null; \
            apt-get update -qq && apt-get install -y -qq gcc-mingw-w64-x86-64 >/dev/null 2>&1; \
            cargo build --release --target x86_64-pc-windows-gnu \
            && cp target/x86_64-pc-windows-gnu/release/schema-engine.exe /app/binaries/schema-engine-windows-x64.exe" \
        || die "Build schema-engine (linux/windows) falló"

    docker run --rm -v "${app}:/app" -v "schema-${VOL_TGT_DARWIN}:/app/target" \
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
        || die "Build schema-engine (macOS) falló"
    ok "schema-engine compilado (4 plataformas)"
}

# ─────────────────────────────────────────────────────────────────────────────
# EMPAQUETADO
# ─────────────────────────────────────────────────────────────────────────────
# Empaquetador portable (zip → 7z → Compress-Archive). Recibe los archivos EN
# ORDEN y los mete PLANOS en el .zip respetando ese orden.
#
# CRÍTICO: el PRIMER archivo debe ser el EJECUTABLE. core/Donwloader.extractBinary
# toma la PRIMERA entrada del ZIP como el binario principal (lo demás conserva su
# nombre). Si el ejecutable no va primero, core escribe una .so como ejecutable
# → SIGSEGV (el bug que rompió la v1.1.1 de Linux). Por eso forzamos el orden.
#
# Uso: make_zip <out.zip> <ejecutable> [lib1] [lib2] ...
make_zip() {
    local out_zip="$1"; shift
    rm -f "$out_zip"
    if command -v zip >/dev/null 2>&1; then
        zip -q -j "$out_zip" "$@"                       # -j: plano; respeta el orden de args
    elif command -v 7z >/dev/null 2>&1; then
        7z a -tzip -bso0 -bsp0 -mcu=on "$out_zip" "$@" >/dev/null
    elif command -v powershell.exe >/dev/null 2>&1; then
        # Compress-Archive respeta el orden del array -Path (archivos explícitos,
        # NO wildcard) → la 1ª ruta queda como 1ª entrada del zip.
        local arr=""
        for f in "$@"; do arr="${arr:+$arr,}\"$(hostpath "$f")\""; done
        powershell.exe -NoProfile -NonInteractive -Command \
            "Compress-Archive -Path $arr -DestinationPath \"$(hostpath "$out_zip")\" -Force" >/dev/null
    else
        die "No encontré herramienta de compresión (zip, 7z ni powershell.exe)"
    fi
    [ -f "$out_zip" ] || die "No se generó el ZIP: $out_zip"
}

# Verifica que el STANDALONE sea un EJECUTABLE de verdad y no una librería
# (cdylib .so/.dylib). Este chequeo evita el bug que rompió la v1.1.1 de Linux:
# se publicó la `libquery_engine.so` (ET_DYN sin PT_INTERP) bajo el nombre del
# ejecutable → SIGSEGV al hacer execve. Si algo no es ejecutable, el build FALLA.
verify_executable() {
    local f="$1"
    command -v file >/dev/null 2>&1 || { warn "  'file' no disponible: salto verificación de $f"; return 0; }
    local info; info="$(file -b "$f" 2>/dev/null)"
    case "$info" in
        *"shared object"*|*"shared library"*)
            die "  $f es una LIBRERÍA, no un ejecutable → no se publica.
       file: $info
       (¿el build copió libquery_engine.{so,dylib} en vez del bin?)" ;;
    esac
    case "$info" in
        *executable*) : ;;  # ELF/Mach-O/PE executable → ok
        *) die "  $f no parece un ejecutable válido → file: $info" ;;
    esac
}

# $1 = engine, $2 = 1 si incluye libs embebidas (.node + .dll/.so/.dylib)
package_engine() {
    local engine="$1" has_libs="$2"
    local src="$ROOT/engines/$engine/binaries"
    local out="$src/$VERSION"

    [ -d "$src" ] || { warn "No existe $src — salto $engine"; return; }
    step "Empaquetando $engine $VERSION → $out"
    mkdir -p "$out"

    local built=0
    for plat in "${PLATFORMS[@]}"; do
        local binext libext
        case "$plat" in
            windows-*) binext=".exe"; libext="dll" ;;
            macos-*)   binext="";     libext="dylib" ;;
            linux-*)   binext="";     libext="so" ;;
        esac

        local bin_src="$src/${engine}-${plat}${binext}"
        if [ ! -f "$bin_src" ]; then
            warn "  falta binario ${engine}-${plat}${binext} — salto $plat"
            continue
        fi

        verify_executable "$bin_src"   # ← gate: no empaquetar librerías como ejecutable

        local stage="$out/.stage-$plat"
        rm -rf "$stage"; mkdir -p "$stage"

        cp "$bin_src" "$stage/${engine}-${VERSION}-${plat}${binext}"   # ejecutable CON versión

        # Orden de empaquetado: EL EJECUTABLE PRIMERO (core lo extrae como binario
        # principal por ser la 1ª entrada del zip), luego las libs.
        local files=("$stage/${engine}-${VERSION}-${plat}${binext}")

        if [ "$has_libs" = "1" ]; then                                  # libs SIN versión
            local emb="$src/${engine}-embedded-${plat}.${libext}"
            local node="$src/${engine}-node-${plat}.node"
            if [ -f "$emb" ];  then cp "$emb"  "$stage/"; files+=("$stage/$(basename "$emb")");  else warn "  falta embedded para $plat"; fi
            if [ -f "$node" ]; then cp "$node" "$stage/"; files+=("$stage/$(basename "$node")"); else warn "  falta napi (.node) para $plat"; fi
        fi

        make_zip "$out/${engine}-${VERSION}-${plat}.zip" "${files[@]}"
        rm -rf "$stage"
        ok "  $(basename "$out/${engine}-${VERSION}-${plat}.zip")"
        built=$((built+1))
    done

    [ "$built" -gt 0 ] && ok "$engine: $built ZIP(s) en $out" || warn "$engine: nada empaquetado"
}

# ─────────────────────────────────────────────────────────────────────────────
# EJECUCIÓN
# ─────────────────────────────────────────────────────────────────────────────
step "Dbcube · binarios $VERSION  (build=$DO_BUILD pack=$DO_PACK which=$WHICH)"

if [ "$DO_BUILD" = "1" ]; then
    case "$WHICH" in
        all)    build_query_engine; build_schema_engine ;;
        query)  build_query_engine ;;
        schema) build_schema_engine ;;
    esac
fi

if [ "$DO_PACK" = "1" ]; then
    case "$WHICH" in
        all)    package_engine "query-engine" 1; package_engine "schema-engine" 0 ;;
        query)  package_engine "query-engine" 1 ;;
        schema) package_engine "schema-engine" 0 ;;
    esac
    echo
    ok "Listo. Sube los ZIPs a github.com/Dbcube/binaries/releases y actualiza"
    echo -e "   ${YELLOW}github/binaries/query-engines.json${NC} (nueva entrada $VERSION de primera)."
fi
