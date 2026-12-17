# CODEX-2026.12.17: update to CODEX-2026.11.29 for LFCP Workbench

Read [CODEX-2026.11.29.md](CODEX-2026.11.29.md) first; its build, release and gate rules still hold, with the changes below.

## What changed since 11.29
- Test browsers: Firefox 158, ungoogled Chromium 156 and WebKitGTK 2.54.5 (replaces 2.52.6 as the standard). Read the `browsers` branch README of the private knowledge-base repository before any run, run one browser at a time and print versions.
- The live app on `main` is still the 2026.12.05.0930 build (PR 224 fixed the decimal-column summary scaling). Everything since is the rebuild: its source lives on branch `claude/project-thread-ebqt7s` and is not on `main`.
- `main` only gains a hosted rebuild tester page under `site/rebuild-tester/` (PRs 225 to 235; newest tester version 2026.12.17.0852, rebuild 5cf92dc). The page cannot run in the cloud in WebKitGTK (no browser file storage there), so that browser is checked another way.
- Rebuild tester races compare against DuckDB, Arrow JS 21.2.0 (zstd-compressed files) and Arquero, with a per-side same-answers check; cloud runs are breakage checks only, never device speed. Real numbers come from the owner's devices through the tester page, one run per device.
- Known open items in the rebuild are recorded in the private handoffs under /mnt/project-files (lead 3 and part 2 notes); this file does not repeat them.

## Rules that did not change
Commits as JNFoo with only a Co-Authored-By trailer; PR bodies say "Requested by the owner"; no owner real name anywhere; no Node speed numbers; check the Pages run after every merge and wait 10 minutes after a deploy before sending a link.
