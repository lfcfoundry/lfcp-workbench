#!/bin/bash
TCR_ROOT=${TCR_ROOT:-/tmp/tcr}
cd "$TCR_ROOT"
pick(){ grep -oE '"(liveMs|doneMs)":[0-9]+|"step":"save","ms":[0-9]+|"werr"[^}]{0,60}' | paste -sd' '; }
for i in 1 2 3 4 5 6 7 8; do
 if [ $((i%2)) = 0 ]; then order="bw_new bw_old"; else order="bw_old bw_new"; fi
 for w in $order; do echo "== firefox h6x $i $w $(bash run2h.sh firefox w20_h6x_${i}_$w "wb=$w&nochart=1" 2>&1 | pick)"; done
done
for i in 4 5 6 7 8 9; do
 if [ $((i%2)) = 0 ]; then order="bw_new bw_old"; else order="bw_old bw_new"; fi
 for w in $order; do echo "== firefox ecomx $i $w $(bash run2e.sh firefox w20_ecomx_${i}_$w "wb=$w&nochart=1" 2>&1 | pick)"; done
done
