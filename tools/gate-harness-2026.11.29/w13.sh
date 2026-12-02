#!/bin/bash
TCR_ROOT=${TCR_ROOT:-/tmp/tcr}
FD_ROOT=${FD_ROOT:-/tmp/fd}
cd "$TCR_ROOT"
pick(){ grep -oE '"(liveMs|doneMs)":[0-9]+|"step":"(sf|derive|save)","ms":[0-9]+|"werr"[^}]{0,60}' | paste -sd' '; }
for i in 1 2 3 4; do
 if [ $((i%2)) = 0 ]; then order="bw_new bw_old"; else order="bw_old bw_new"; fi
 for w in $order; do echo "== chromium h4 $i $w $(GATE_TAG=w13_chromium_h4_${i}_$w PAGE=t_h4.html timeout 150 node pw2.cjs "?wb=$w&nochart=1" 2>&1 | pick)"; done
 for w in $order; do echo "== firefox h4 $i $w $(bash run2w.sh firefox wk13_${i}_$w "wb=$w&nochart=1" 2>&1 | pick)"; done
 for w in $order; do echo "== chromium taxi $i $w $(GATE_TAG=w13_chromium_taxi_${i}_$w timeout 100 node pw2.cjs "?wb=$w&nochart=1" 2>&1 | pick)"; done
 for w in $order; do echo "== firefox ecom $i $w $(bash run2e.sh firefox we13_${i}_$w "wb=$w&nochart=1" 2>&1 | pick)"; done
done
cd "$FD_ROOT"
for k in 1 2 3 4; do
 if [ $((k%2)) = 0 ]; then order="bw_new bw_old"; else order="bw_old bw_new"; fi
 for w in $order; do PAGEQ="wt.html?wb=$w&nochart=1" TMO=250 FD_ROOT="$FD_ROOT" python3 wkrun.py wk "$TCR_ROOT/site2/h4.txt" x x wk_$w$RANDOM >/dev/null 2>&1; f=$(ls -t wkout_wk_$w*.jsonl | head -1); echo "== webkit h4 $k $w: $(grep -oE '"(liveMs|doneMs)":[0-9]+|"step":"(sf|derive|save)","ms":[0-9]+' $f | paste -sd' ')"; done
done
