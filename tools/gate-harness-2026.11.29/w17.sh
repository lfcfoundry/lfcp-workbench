#!/bin/bash
cd /tmp/tcr
pick(){ grep -oE '"(liveMs|doneMs)":[0-9]+|"step":"save","ms":[0-9]+|"werr"[^}]{0,60}' | paste -sd' '; }
for i in 1 2 3 4 5 6 7 8; do
 if [ $((i%2)) = 0 ]; then order="bw_new bw_old"; else order="bw_old bw_new"; fi
 for w in $order; do echo "== chromium h6x $i $w $(PAGE=t_h6.html timeout 100 node pw2.cjs "?wb=$w&nochart=1" 2>&1 | pick)"; done
done
bash /tmp/tcr/w10.sh
