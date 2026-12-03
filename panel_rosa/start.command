#!/bin/sh
set -eu
cd "$(dirname "$0")"
port=${MATHBOT_ROSA_PORT:-8419}
url="http://localhost:$port/"
ready() { curl --silent --fail "$url" | grep -q '<title>MathBot · Panel de la rosa</title>'; }
show() {
  if [ "$(uname)" = Darwin ] && [ -d '/Applications/Google Chrome.app' ]; then
    open -a 'Google Chrome' "$url"
  elif command -v xdg-open >/dev/null; then
    xdg-open "$url"
  fi
}
if ready; then
  show
  exit 0
fi
printf 'Panel MathBot: %s\nDeja esta ventana abierta mientras lo usas.\n' "$url"
python3 -m http.server "$port" --bind 127.0.0.1 &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT
trap 'exit 0' INT TERM
for attempt in 1 2 3 4 5; do
  if ready; then
    show
    wait "$server"
    exit
  fi
  sleep 1
done
printf 'No se pudo iniciar el panel en el puerto %s.\n' "$port" >&2
exit 1
