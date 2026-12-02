#!/bin/bash
which=$1; tag=$2; q=$3; port=$((9300+RANDOM%500)); log=/tmp/tcr/o2_$tag.txt
: "${FIREFOX_PATH:=/usr/bin/firefox}"; : "${CHROMIUM_PATH:=/usr/bin/chromium}"
node /tmp/tcr/srv2.cjs "$port" /tmp/tcr/site2 "$log" & srv=$!; sleep 0.5; prof=$(mktemp -d)
url="http://127.0.0.1:$port/t_ec.html?$q"
if [ "$which" = firefox ]; then browser=$FIREFOX_PATH; else browser=$CHROMIUM_PATH; fi
"$browser" --version >&2
if [ "$which" = firefox ]; then "$browser" --headless --no-remote --profile "$prof" "$url" >/dev/null 2>&1 & else "$browser" --headless=new --no-sandbox --disable-gpu --user-data-dir="$prof" "$url" >/dev/null 2>&1 & fi
b=$!; t0=$(date +%s); while ! grep -q END $log && [ $(( $(date +%s)-t0 )) -lt 60 ]; do sleep 1; done; kill $b $srv 2>/dev/null; cat $log | cut -c1-500; rm -rf $prof
