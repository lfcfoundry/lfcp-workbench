#!/bin/bash
cd /tmp/tcr
for i in 1 2 3 4; do
 if [ $((i%2)) = 0 ]; then order="bw_new bw_old"; else order="bw_old bw_new"; fi
 for w in $order; do echo "== chromium taxi $i $w $(timeout 100 node pw2.cjs "?wb=$w&nochart=1" 2>&1 | grep -oE '"step":"(save|filter|sort)","ms":[0-9]+|"doneMs":[0-9]+' | paste -sd' ')"; done
 for w in $order; do echo "== chromium ecom $i $w $(PAGE=t_ec.html timeout 100 node pw2.cjs "?wb=$w&nochart=1" 2>&1 | grep -oE '"step":"(save|filter|sort)","ms":[0-9]+|"doneMs":[0-9]+' | paste -sd' ')"; done
 for w in $order; do echo "== firefox ecom $i $w $(bash run2e.sh firefox we_${i}_$w "wb=$w&nochart=1" 2>&1 | grep -oE '"step":"(save|filter|sort)","ms":[0-9]+|"doneMs":[0-9]+' | paste -sd" ")"; done
 for w in $order; do echo "== firefox taxi $i $w $(bash run2.sh firefox wt_${i}_$w "wb=$w&nochart=1" 2>&1 | grep -oE '"step":"(save|filter|sort)","ms":[0-9]+|"doneMs":[0-9]+' | paste -sd' ')"; done
done
cd /tmp/fd
for w in bw_old bw_new bw_new bw_old bw_old bw_new bw_new bw_old; do PAGEQ="wt.html?wb=$w&nochart=1" TMO=200 python3 wkrun.py wk /tmp/tcr/site2/taxi.csv x x wt_$w$RANDOM >/dev/null 2>&1; f=$(ls -t wkout_wt_$w*.jsonl | head -1); echo "== webkit taxi $w: $(grep -oE '"step":"(save|filter|sort)","ms":[0-9]+|"doneMs":[0-9]+' $f | paste -sd' ')"; done
for w in bw_old bw_new bw_new bw_old bw_old bw_new bw_new bw_old; do PAGEQ="wt.html?wb=$w&nochart=1" TMO=200 python3 wkrun.py wk /tmp/tcr/site2/ecom.csv x x we_$w$RANDOM >/dev/null 2>&1; f=$(ls -t wkout_we_$w*.jsonl | head -1); echo "== webkit ecom $w: $(grep -oE '"step":"(save|filter|sort)","ms":[0-9]+|"doneMs":[0-9]+' $f | paste -sd' ')"; done
