#!/bin/bash
cd /tmp/fd
for w in bw_old bw_new bw_new bw_old bw_old bw_new; do PAGEQ="wt.html?wb=$w&nochart=1" TMO=200 python3 wkrun.py wk /tmp/tcr/site2/taxi.csv x x wt_$w$RANDOM >/dev/null 2>&1; f=$(ls -t wkout_wt_$w*.jsonl | head -1); echo "== webkit taxi $w: $(grep -oE '"step":"(save|filter|sort)","ms":[0-9]+|"doneMs":[0-9]+' $f | paste -sd' ')"; done
for w in bw_old bw_new bw_new bw_old bw_old bw_new; do PAGEQ="wt.html?wb=$w&nochart=1" TMO=200 python3 wkrun.py wk /tmp/tcr/site2/ecom.csv x x we_$w$RANDOM >/dev/null 2>&1; f=$(ls -t wkout_we_$w*.jsonl | head -1); echo "== webkit ecom $w: $(grep -oE '"step":"(save|filter|sort)","ms":[0-9]+|"doneMs":[0-9]+' $f | paste -sd' ')"; done
