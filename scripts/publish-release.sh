#!/usr/bin/env bash
#
# publish-release.sh — Publica un release YA PREPARADO de Dbcube.
#
# A diferencia de update-and-publish.sh, este script NO toca versiones, NO
# compila y NO escribe credenciales en ningún sitio: publica exactamente lo que
# hay en disco, que es lo que se probó. La versión se lee de cada package.json.
#
# Es idempotente: lo que ya esté publicado se salta, así que si falla a medias
# basta con volver a lanzarlo.
#
# ORDEN (importa):
#   1. Assets de los motores en GitHub  (los clientes aún no los ven)
#   2. Paquetes npm, en orden de dependencias
#   3. Manifest de binarios             (a partir de aquí `dbcube update` ve la versión)
#
# Si el manifest se empujase ANTES que los assets, cada `dbcube update` fallaría
# al descargar un ZIP que todavía no existe.
#
# REQUISITOS
#   npm:  sesión iniciada        ->  npm login        (comprobar: npm whoami)
#   gh:   GitHub CLI con sesión  ->  gh auth login    (comprobar: gh auth status)
#
# USO
#   ./scripts/publish-release.sh                # todo
#   ./scripts/publish-release.sh --only npm     # solo npm
#   ./scripts/publish-release.sh --only assets  # solo ZIPs a GitHub
#   ./scripts/publish-release.sh --only manifest
#   ./scripts/publish-release.sh --dry-run      # enseña lo que haría
#   NPM_OTP=123456 ./scripts/publish-release.sh # si la cuenta npm tiene 2FA
#   MANIFEST_DIR=../binaries ./scripts/publish-release.sh  # clon de Dbcube/binaries (default: ../binaries)
#
set -euo pipefail
export MSYS_NO_PATHCONV=1

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# En Git Bash pwd devuelve /h/Git/...; node y gh (binarios de Windows) necesitan
# H:/Git/.... La forma con barras normales sirve a la vez para bash y para ellos.
command -v cygpath >/dev/null 2>&1 && ROOT="$(cygpath -m "$ROOT")"
BIN_REPO="Dbcube/binaries"

RED=$'\033[0;31m'; GREEN=$'\033[0;32m'; YELLOW=$'\033[1;33m'; BLUE=$'\033[0;34m'; NC=$'\033[0m'
step() { echo -e "${BLUE}▸ $1${NC}"; }
ok()   { echo -e "${GREEN}✓ $1${NC}"; }
skip() { echo -e "${YELLOW}• $1${NC}"; }
die()  { echo -e "${RED}✗ $1${NC}" >&2; exit 1; }

ONLY="all"; DRY=0
while [ $# -gt 0 ]; do
    case "$1" in
        --only)    ONLY="${2:-}"; shift 2 ;;
        --dry-run) DRY=1; shift ;;
        *) die "Argumento desconocido: $1" ;;
    esac
done
case "$ONLY" in all|npm|assets|manifest) ;; *) die "--only debe ser npm, assets o manifest" ;; esac

run() { if [ "$DRY" = 1 ]; then echo "    [dry-run] $*"; else "$@"; fi; }
wants() { [ "$ONLY" = all ] || [ "$ONLY" = "$1" ]; }

pkg_field() { node -e "process.stdout.write(String(require('$1/package.json').$2))"; }

# Orden de dependencias: nadie se publica antes que aquello de lo que depende.
PACKAGES=(core ai vector rag schema-builder query-builder dbcube cli)

VERSION="$(pkg_field "$ROOT/packages/core" version)"
# Clon de github.com/Dbcube/binaries (manifest que leen los clientes).
MANIFEST_DIR="${MANIFEST_DIR:-$ROOT/../binaries}"
# Los motores llevan su propia numeración (v2.x), independiente de npm (6.x).
# Se publica la versión que está al frente del manifest; ENGINE_VERSION la fija.
ENGINE_VERSION="${ENGINE_VERSION:-$(node -e "process.stdout.write(require('$MANIFEST_DIR/query-engines.json')[0].version)")}"
case "$ENGINE_VERSION" in v*) ;; *) ENGINE_VERSION="v$ENGINE_VERSION" ;; esac
PLATFORMS=(windows-x64 linux-x64 macos-x64 macos-arm64)

echo
step "Dbcube · release $VERSION (motores $ENGINE_VERSION) · alcance: $ONLY$([ "$DRY" = 1 ] && echo ' · DRY-RUN')"
echo

# ── Comprobaciones previas: fallar ANTES de publicar nada ─────────────────────
for p in "${PACKAGES[@]}"; do
    v="$(pkg_field "$ROOT/packages/$p" version)"
    [ "$v" = "$VERSION" ] || die "$p está en $v y el release es $VERSION: versiones desalineadas"
done
ok "Los ${#PACKAGES[@]} paquetes están en $VERSION"

if wants assets || wants manifest; then
    for e in query-engine schema-engine; do
        for plat in "${PLATFORMS[@]}"; do
            z="$ROOT/engines/$e/binaries/$ENGINE_VERSION/$e-$ENGINE_VERSION-$plat.zip"
            [ -f "$z" ] || die "Falta $z (¿se ejecutó package-binaries.sh $ENGINE_VERSION all --build?)"
        done
    done
    ok "Los 8 ZIPs de $ENGINE_VERSION están en disco"
fi

if wants npm && [ "$DRY" = 0 ]; then
    npm whoami >/dev/null 2>&1 || die "npm no tiene sesión válida. Ejecuta: npm login"
    ok "npm: sesión de $(npm whoami)"
fi
if { wants assets || wants manifest; } && [ "$DRY" = 0 ]; then
    command -v gh >/dev/null 2>&1 || die "Falta GitHub CLI. Instala con: winget install GitHub.cli  (y luego gh auth login)"
    gh auth status >/dev/null 2>&1 || die "gh no tiene sesión. Ejecuta: gh auth login"
    ok "gh: sesión iniciada"
fi
echo

# ── 1. Assets de los motores ──────────────────────────────────────────────────
if wants assets; then
    step "1/3 · ZIPs de los motores → github.com/$BIN_REPO"
    for e in query-engine schema-engine; do
        existing=""
        [ "$DRY" = 0 ] && existing="$(gh release view "$e" --repo "$BIN_REPO" --json assets --jq '.assets[].name' 2>/dev/null || true)"
        for plat in "${PLATFORMS[@]}"; do
            name="$e-$ENGINE_VERSION-$plat.zip"
            if printf '%s\n' "$existing" | grep -qx "$name"; then
                skip "$name ya está subido"
            else
                run gh release upload "$e" "$ROOT/engines/$e/binaries/$ENGINE_VERSION/$name" --repo "$BIN_REPO"
                ok "$name"
            fi
        done
    done
    echo
fi

# ── 2. Paquetes npm ───────────────────────────────────────────────────────────
if wants npm; then
    step "2/3 · Paquetes npm (orden de dependencias)"
    OTP_ARGS=()
    [ -n "${NPM_OTP:-}" ] && OTP_ARGS=(--otp "$NPM_OTP")

    for p in "${PACKAGES[@]}"; do
        name="$(pkg_field "$ROOT/packages/$p" name)"
        if npm view "$name@$VERSION" version >/dev/null 2>&1; then
            skip "$name@$VERSION ya publicado"
            continue
        fi
        if [ -f "$ROOT/packages/$p/tsup.config.ts" ] && [ ! -f "$ROOT/packages/$p/dist/index.d.ts" ]; then
            die "$name no tiene dist/index.d.ts: compílalo antes (bun run build)"
        fi
        # Sin esperas de propagación entre paquetes: `npm publish` solo sube el
        # tarball y no resuelve dependencias, así que no necesita que la versión
        # anterior ya esté servida. Esperar solo servía para agotar el código OTP
        # (dura ~30 s) a mitad del release.
        if ! ( cd "$ROOT/packages/$p" && run npm publish --access public "${OTP_ARGS[@]}" ); then
            echo
            die "Falló $name. Si fue por 2FA o el código caducó, relanza con un código nuevo:
     NPM_OTP=<código> ./scripts/publish-release.sh --only npm
   Lo ya publicado se salta solo."
        fi
        ok "$name@$VERSION"
    done
    echo
fi

# ── 3. Manifest ───────────────────────────────────────────────────────────────
if wants manifest; then
    step "3/3 · Manifest de binarios"
    if [ "$DRY" = 0 ]; then
        # Solo se publica si TODOS los assets existen de verdad en GitHub.
        for e in query-engine schema-engine; do
            have="$(gh release view "$e" --repo "$BIN_REPO" --json assets --jq '.assets[].name')"
            for plat in "${PLATFORMS[@]}"; do
                printf '%s\n' "$have" | grep -qx "$e-$ENGINE_VERSION-$plat.zip" \
                    || die "Falta $e-$ENGINE_VERSION-$plat.zip en GitHub: el manifest NO se empuja"
            done
        done
        ok "Los 8 assets existen en GitHub"
    fi
    for m in query-engines.json schema-engines.json; do
        top="$(node -e "process.stdout.write(require('$MANIFEST_DIR/$m')[0].version)")"
        [ "$top" = "$ENGINE_VERSION" ] || die "$m tiene $top al frente, no $ENGINE_VERSION"
    done
    run git -C "$MANIFEST_DIR" push
    ok "Manifest publicado: dbcube update ya resuelve $ENGINE_VERSION"
    echo
fi

ok "Hecho."
