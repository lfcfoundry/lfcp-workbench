#!/bin/bash
set -u
TCR_ROOT=${TCR_ROOT:-/tmp/tcr}
AA_ROUNDS=${AA_ROUNDS:-4}
AB_ROUNDS=${AB_ROUNDS:-4}
PW_WAIT_MS=${PW_WAIT_MS:-90000}
RUN_TIMEOUT_SECS=${RUN_TIMEOUT_SECS:-90}
CHROMIUM_PATH=${CHROMIUM_PATH:-/usr/bin/chromium}
FIREFOX_PATH=${FIREFOX_PATH:-/usr/bin/firefox}
RUN_ID=${RUN_ID:-$(date +%Y%m%d-%H%M%S)}
STOP_ON_INCOMPLETE=${STOP_ON_INCOMPLETE:-1}
BROWSERS=${BROWSERS:-"chromium firefox"}

if [ ! -f "$TCR_ROOT/site2/ecom.csv" ] || [ ! -f "$TCR_ROOT/site2/t_ec.html" ]; then
  echo "Missing e-commerce gate data or page under $TCR_ROOT/site2" >&2
  exit 2
fi
"$CHROMIUM_PATH" --version
"$FIREFOX_PATH" --version

run_cell() {
  browser=$1 phase=$2 round=$3 slot=$4 arm=$5
  tag="ecom-${browser}-${phase}-${round}-${slot}-${arm}-${RUN_ID}"
  output="$TCR_ROOT/diagnostic-${tag}.log"
  if [ -e "$output" ]; then
    echo "Refusing to replace existing diagnostic log: $output" >&2
    return 73
  fi
  if [ "$browser" = chromium ]; then
    (cd "$TCR_ROOT" && TCR_ROOT="$TCR_ROOT" GATE_TAG="$tag" PAGE=t_ec.html PW_WAIT_MS="$PW_WAIT_MS" CHROMIUM_PATH="$CHROMIUM_PATH" timeout "$((PW_WAIT_MS / 1000 + 30))" node pw2.cjs "?wb=$arm&nochart=1") >"$output" 2>&1
    status=$?
  else
    TCR_ROOT="$TCR_ROOT" RUN_TIMEOUT_SECS="$RUN_TIMEOUT_SECS" FIREFOX_PATH="$FIREFOX_PATH" \
      GATE_SERVER_LOG="$TCR_ROOT/server_${tag}.jsonl" BROWSER_LOG="$TCR_ROOT/browser_${tag}.log" \
      bash "$TCR_ROOT/run2e.sh" firefox "$tag" "wb=$arm&nochart=1" >"$output" 2>&1
    status=$?
  fi
  echo "CELL browser=$browser phase=$phase round=$round slot=$slot arm=$arm exit=$status log=$output"
  cat "$output"
  return "$status"
}

for browser in $BROWSERS; do
  if [ "$AA_ROUNDS" -gt 0 ]; then
    for round in $(seq 1 "$AA_ROUNDS"); do
      run_cell "$browser" aa "$round" A bw_old || { [ "$STOP_ON_INCOMPLETE" = 1 ] && exit 1; }
      run_cell "$browser" aa "$round" B bw_old || { [ "$STOP_ON_INCOMPLETE" = 1 ] && exit 1; }
    done
  fi
  if [ "$AB_ROUNDS" -gt 0 ]; then
    for round in $(seq 1 "$AB_ROUNDS"); do
      if [ $((round % 2)) -eq 0 ]; then order="bw_new bw_old"; else order="bw_old bw_new"; fi
      slot=1
      for arm in $order; do
        run_cell "$browser" ab "$round" "$slot" "$arm" || { [ "$STOP_ON_INCOMPLETE" = 1 ] && exit 1; }
        slot=$((slot + 1))
      done
    done
  fi
done
