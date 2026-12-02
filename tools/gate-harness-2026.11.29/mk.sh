#!/bin/bash
c=$1; d=/tmp/tcr/site2/b_$c; rm -rf $d; mkdir -p $d; cd /tmp/claude-0/w/wt; git archive $c app src vendor | tar -x -C $d; ln -sfn $d /tmp/tcr/site2/b_$c.lnk 2>/dev/null
