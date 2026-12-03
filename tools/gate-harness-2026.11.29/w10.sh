#!/bin/bash
TCR_ROOT=${TCR_ROOT:-/tmp/tcr}
FD_ROOT=${FD_ROOT:-/tmp/fd}
cd "$TCR_ROOT"
for i in 1 2 3 4; do
 if [ $((i%2)) = 0 ]; then order="bw_new bw_old"; else order="bw_old bw_new"; fi
 for w in $order; do echo "== chromium taxi $i $w $(GATE_TAG=w10_chromium_taxi_${i}_$w timeout 100 node pw2.cjs "?wb=$w&nochart=1" 2>&1 | grep -oE '"step":"(save|filter|sort)","ms":[0-9]+|"doneMs":[0-9]+' | paste -sd' ')"; done
 for w in $order; do echo "== chromium ecom $i $w $(GATE_TAG=w10_chromium_ecom_${i}_$w PAGE=t_ec.html timeout 100 node pw2.cjs "?wb=$w&nochart=1" 2>&1 | grep -oE '"step":"(save|filter|sort)","ms":[0-9]+|"doneMs":[0-9]+' | paste -sd' ')"; done
 for w in $order; do echo "== firefox ecom $i $w $(bash run2e.sh firefox we10_${i}_$w "wb=$w&nochart=1" 2>&1 | grep -oE '"step":"(save|filter|sort)","ms":[0-9]+|"doneMs":[0-9]+' | paste -sd" ")"; done
 for w in $order; do echo "== firefox taxi $i $w $(bash run2.sh firefox wt10_${i}_$w "wb=$w&nochart=1" 2>&1 | grep -oE '"step":"(save|filter|sort)","ms":[0-9]+|"doneMs":[0-9]+' | paste -sd' ')"; done
done
cd "$FD_ROOT"
for w in bw_old bw_new bw_new bw_old bw_old bw_new bw_new bw_old; do PAGEQ="wt.html?wb=$w&nochart=1" TMO=200 FD_ROOT="$FD_ROOT" python3 wkrun.py wk "$TCR_ROOT/site2/taxi.csv" x x wt_$w$RANDOM >/dev/null 2>&1; f=$(ls -t wkout_wt_$w*.jsonl | head -1); echo "== webkit taxi $w: $(grep -oE '"step":"(save|filter|sort)","ms":[0-9]+|"doneMs":[0-9]+' $f | paste -sd' ')"; done
for w in bw_old bw_new bw_new bw_old bw_old bw_new bw_new bw_old; do PAGEQ="wt.html?wb=$w&nochart=1" TMO=200 FD_ROOT="$FD_ROOT" python3 wkrun.py wk "$TCR_ROOT/site2/ecom.csv" x x we_$w$RANDOM >/dev/null 2>&1; f=$(ls -t wkout_we_$w*.jsonl | head -1); echo "== webkit ecom $w: $(grep -oE '"step":"(save|filter|sort)","ms":[0-9]+|"doneMs":[0-9]+' $f | paste -sd' ')"; done
