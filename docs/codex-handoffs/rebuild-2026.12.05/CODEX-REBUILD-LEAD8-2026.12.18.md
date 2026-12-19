# Codex note: Workbench rebuild lead 8 (Dec 18, 2026 evening)

What is pushed: branch claude/project-thread-ebqt7s at bcf1f9f (lead 7's chain through fb61ef3 plus docs). Lead 8 has pushed nothing yet.

Local candidates (not pushed, need the owner's tap):
- bb78d2b: every browser sends the big label counts at the last import step (LCEARLY) and runs the post-import sort practice in small pieces that give way to any request (RSPIECE). Before, both were WebKitGTK only. Old way: #lcwkonly, #rswwkonly.
- 5bad6d2 (on bb78d2b): at most 4 helpers on every device (phones already had 4). Old rule (threads - 1, up to 12): #allthreads.

Why: owner devices (8-thread desktop, 16-thread laptop, Firefox) show the first summary at 0.15-0.25 s against live 0.04 s, and "at most 4 helpers" made the e-commerce first page 25-37% faster.

Checks so far: Firefox same-batch race A1 shows bcf1f9f level with 53aad0e (no 10% slowdown). Race A3 (bb78d2b vs bcf1f9f): Firefox e-commerce first summary 20.5/18.5 vs 28.5/30.5 ms, whole job level.

Update (7:58 PM Detroit (Fri Dec 18)): pushed bb78d2b, 5bad6d2 and 4380b6d (owner taps). 4380b6d: Chromium runs the made-up first-page read before the spare helpers' practice (#weafter = after); since 671b198, 2 of 3 Chromium e-commerce reopens 1.5 s after Save waited 75-150 ms, now 9 ms. Rebuild head 4380b6d.
