#!/bin/bash
set -u
which=${1:?browser is required}
tag=${2:?tag is required}
q=${3:?query string is required}
TCR_ROOT=${TCR_ROOT:-/tmp/tcr}
port=$((9300 + RANDOM % 500))
log=${GATE_LOG_FILE:-$TCR_ROOT/o2_$tag.txt}
server_log=${GATE_SERVER_LOG:-$TCR_ROOT/server_$tag.jsonl}
browser_log=${BROWSER_LOG:-$TCR_ROOT/browser_$tag.log}
timeout_s=${RUN_TIMEOUT_SECS:-60}
FIREFOX_PATH=${FIREFOX_PATH:-/usr/bin/firefox}
CHROMIUM_PATH=${CHROMIUM_PATH:-/usr/bin/chromium}
for path in "$log" "$server_log" "$browser_log" "$TCR_ROOT/server_stdout_$tag.log"; do
  if [ -e "$path" ]; then
    echo "Refusing to replace existing cell log: $path" >&2
    exit 73
  fi
done

GATE_SERVER_LOG="$server_log" node "$TCR_ROOT/srv2.cjs" "$port" "$TCR_ROOT/site2" "$log" \
  >"$TCR_ROOT/server_stdout_$tag.log" 2>&1 &
srv=$!
sleep 0.5
prof=$(mktemp -d)
url="http://127.0.0.1:$port/t_ec.html?$q"
if [ "$which" = firefox ]; then browser=$FIREFOX_PATH; else browser=$CHROMIUM_PATH; fi
"$browser" --version >&2
if [ "$which" = firefox ]; then
  "$browser" --headless --no-remote --profile "$prof" "$url" >"$browser_log" 2>&1 &
else
  "$browser" --headless=new --no-sandbox --disable-gpu --user-data-dir="$prof" "$url" >"$browser_log" 2>&1 &
fi
b=$!
t0=$(date +%s)
complete=0
while [ $(( $(date +%s) - t0 )) -lt "$timeout_s" ]; do
  if grep -q '"END":1' "$log" 2>/dev/null; then complete=1; break; fi
  if ! kill -0 "$b" 2>/dev/null; then break; fi
  sleep 1
done
kill "$b" "$srv" 2>/dev/null || true
wait "$b" 2>/dev/null || true
wait "$srv" 2>/dev/null || true
rm -rf "$prof"
cat "$log" 2>/dev/null || true
if [ "$complete" -ne 1 ]; then
  echo "RUNNER_TIMEOUT tag=$tag seconds=$timeout_s; event log=$log browser log=$browser_log server log=$server_log" >&2
  exit 124
fi
if grep -q '"cellOk":false' "$log"; then
  echo "CELL_FAILED tag=$tag; event log=$log browser log=$browser_log server log=$server_log" >&2
  exit 1
fi
