#!/bin/bash
TCR_ROOT=${TCR_ROOT:-/tmp/tcr}
FD_ROOT=${FD_ROOT:-/tmp/fd}
cd "$TCR_ROOT"
pick(){ grep -oE '"(liveMs|doneMs)":[0-9]+|"step":"save","ms":[0-9]+|"werr"[^}]{0,60}' | paste -sd' '; }
for i in 1 2 3 4; do
 if [ $((i%2)) = 0 ]; then order="bw_new bw_old"; else order="bw_old bw_new"; fi
 for w in $order; do echo "== chromium h6 $i $w $(GATE_TAG=w12_chromium_h6_${i}_$w PAGE=t_h6.html timeout 100 node pw2.cjs "?wb=$w&nochart=1" 2>&1 | pick)"; done
 for w in $order; do echo "== firefox h6 $i $w $(bash run2h.sh firefox wh12_${i}_$w "wb=$w&nochart=1" 2>&1 | pick)"; done
done
cd "$FD_ROOT"
for k in 1 2 3 4; do
 if [ $((k%2)) = 0 ]; then order="bw_new bw_old"; else order="bw_old bw_new"; fi
 for w in $order; do PAGEQ="wt.html?wb=$w&nochart=1" TMO=200 FD_ROOT="$FD_ROOT" python3 wkrun.py wk "$TCR_ROOT/site2/exo.csv" x x wh_$w$RANDOM >/dev/null 2>&1; f=$(ls -t wkout_wh_$w*.jsonl | head -1); echo "== webkit h6 $k $w: $(grep -oE '"(liveMs|doneMs)":[0-9]+|"step":"save","ms":[0-9]+' $f | paste -sd' ')"; done
done
