# Gate harness (3-browser speed gate), 2026.11.29

Scripts used for the cloud 3-browser gate. Copied into the repo so they can be read without the shared project folder.

- `pw2.cjs`: Chromium via Playwright. `run2*.sh`: Firefox headless. `wkrun.py`: WebKitGTK.
- Gate scripts: `w10.sh` (taxi + e-commerce), `w12.sh` (H6), `w13.sh`/`w14.sh` (H4 + canaries), `w17.sh`, `w18.sh`, `w20.sh`.
- `srv2.cjs`: small static server. `t*.html`, `wt.html`: test pages. `mk.sh`: builds a named copy of the app from a git commit.

They expect `/tmp/tcr` and `/tmp/fd` folders, two builds named `bw_old` (main) and `bw_new` (patch) under `/tmp/tcr/site2/` and `/tmp/fd/site/`, and the real data files (`taxi.csv`, `ecom.csv`, `exo.csv`, `h4.txt`, the gunzipped copies of `site/laptop-race-tester/data/*`).

Browser paths are from the cloud machine and must be adjusted: `/root/browsers/firefox/firefox` (Firefox 158), `/root/browsers/ungoogled-chromium-156.0.8078.79-1-x86_64_linux/chrome` (Chromium 156), WebKitGTK 2.52.6 under xvfb. `mk.sh` also assumes a work checkout at `/tmp/claude-0/w/wt`.
