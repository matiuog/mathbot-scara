#!/bin/sh
set -eu
cd "$(dirname "$0")"

case "${1:-}" in
  --setup)
    command -v uv >/dev/null || { echo 'Instala uv para preparar Python.' >&2; exit 1; }
    command -v npm >/dev/null || { echo 'Instala Node.js y npm para compilar la interfaz.' >&2; exit 1; }
    uv sync --locked
    npm --prefix frontend ci --no-audit --no-fund
    npm --prefix frontend run build
    ;;
  "") ;;
  *) echo 'Uso: ./start.sh [--setup]' >&2; exit 2 ;;
esac

if [ ! -x .venv/bin/python ] || [ ! -f frontend/dist/index.html ]; then
  echo 'Ejecuta ./start.sh --setup la primera vez.' >&2
  exit 1
fi

echo "MathBot Control Studio · http://127.0.0.1:${MATHBOT_PORT:-8420}"
exec .venv/bin/python -m uvicorn backend.main:app --host 127.0.0.1 --port "${MATHBOT_PORT:-8420}"
