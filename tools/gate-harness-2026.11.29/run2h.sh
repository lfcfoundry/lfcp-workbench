#!/bin/bash
which=$1; tag=$2; q=$3; port=$((9300+RANDOM%500)); log=/tmp/tcr/o2_$tag.txt
node /tmp/tcr/srv2.cjs $port /tmp/tcr/site2 $log & srv=$!; sleep 0.5; prof=$(mktemp -d)
url="http://127.0.0.1:$port/t_h6.html?$q"
if [ $which = firefox ]; then /root/browsers/firefox/firefox --headless --no-remote --profile $prof "$url" >/dev/null 2>&1 & else /root/browsers/ungoogled-chromium-156.0.8078.79-1-x86_64_linux/chrome --headless=new --no-sandbox --disable-gpu --user-data-dir=$prof "$url" >/dev/null 2>&1 & fi
b=$!; t0=$(date +%s); while ! grep -q END $log && [ $(( $(date +%s)-t0 )) -lt 60 ]; do sleep 1; done; kill $b $srv 2>/dev/null; cat $log | cut -c1-500; rm -rf $prof
