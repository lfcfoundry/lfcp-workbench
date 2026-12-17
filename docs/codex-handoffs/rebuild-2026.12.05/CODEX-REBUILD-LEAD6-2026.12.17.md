# Codex handoff: Workbench rebuild, lead 6 (Dec 17 2026)

Branch `claude/project-thread-ebqt7s` (lfcp-workbench), head 53aad0e, pushed 5:24 PM Detroit (Thu Dec 17) after the owner's tap ("Push with the merge (12 helpers)"). Rebuild code lives in rb/.

## What landed (oldest first)
- 4703e5e: the summary reply carries timing (when each helper answered, the join step). No behavior change.
- 83b3354: Chromium-family browsers allow about 124 WebAssembly memories per tab, shared by every worker. Working plus spare helpers are kept within what fits (`memRoom()` in rb/worker.js; #nomemcap = old way). The practice parse reuses the helper's reader (one memory fewer).
- 5080712: the import reply carries start-up timing per helper (born, boot, lag, fin) and the coordinator's own start. No behavior change.
- 0c6596f, 7569bf7, 53aad0e: in Chromium-family browsers, the CSV reader (rbparse-shm.wasm), two-column count, filter and export number writer share one memory per helper (owner.js SHM1; each part's fixed data and stack at its own --global-base, scratch above SHMTOP used only inside one call). 12 -> 9 memories per helper, so all 12 helpers fit. #noshm1 = old way; #forceshm turns it on in Firefox and WebKitGTK. Builds and flags are in each .c file header.

## Checks
- Self-test rb/test-user.html: Chromium 156 62/62, Firefox 158 62/62, WebKitGTK 2.54.5 61/61.
- Chromium pretend 8, 12 and 16 helper threads: no failures, same rows (breakage check only).
- Rival race on 53aad0e (e-commerce and taxi, 3 browsers): the rebuild wins every whole job and every Save against live, Arrow, DuckDB and Arquero, with the same rows saved.

## Open
- Owner laptop runs on a new tester version: Chrome and Firefox, arms default, #nowarm, #noshm1; Firefox #owners=4 and #owners=6 for the e-commerce import loss seen on the laptop (not reproduced in the cloud).
- WebKitGTK e-commerce first summary was level with live on 53aad0e. A local follow-up (count from the label counts sent at import) beats live (23.5 vs 38 ms) and waits on its own owner card.
- Reopen part 2's WebAssembly sort (R15) is being raced on top of 53aad0e.

## What the website and docs need when the rebuild ships
- README: the rebuild engine, its helpers per device (up to 12; Chromium memory limit handled), browser storage notes.
- Short changelog line for users; full changelog with tester version and PR number.
- Tester page and docs pages: mention that Chrome and Edge on 8+ thread machines now run all helpers.
