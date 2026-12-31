<!-- prowl-agent -->
## Prowl project context

This repo has a Prowl index of its files, symbols, and how they connect. For any
semantic or structural question -- where code is, what it does, who calls it, or
what a change touches -- **run the read-only prowl CLI first**; do not grep or
read whole files just to locate things. Prowl reindexes what changed before each
query, so answers stay current and are cited to file:line, returned in one call
instead of a grep hit list you then open files to disambiguate.

| Question | First command |
|---|---|
| Map the repository | `prowl overview` |
| Locate a feature or concept | `prowl search "<question>"` |
| Locate a named symbol | `prowl find <name>` |
| Read one symbol's source | `prowl def <name-or-id>` |
| Inspect a file's structure | `prowl outline <path>` |
| Trace who uses a symbol | `prowl references <name-or-id>` |
| Size a change's blast radius | `prowl impact <path>` |
| Inspect uncommitted work | `prowl wip` / `prowl changed` |
| Read a located line range | `prowl peek <file:start-end>` |

Keep grep for exact literal or regex text and glob for filename patterns. CLI
output is token-lean TOON by default; add --format human|toon|json|markdown. If
your harness also wires Prowl as an MCP server, the same index is reachable
there; the CLI needs no server and is the first choice.
<!-- /prowl-agent -->

<!-- prowl-agent:map -->
## Prowl project map

Auto-generated from the Prowl index, refreshed on each `overview`/`init`. Prefer retrieving from Prowl (and reading the cited files) over grepping or relying on training memory; this is the current shape of the repo.

- size: 413 files, 105520 symbols, 895 edges (resolved 366, external deps 517, unresolved 12)
- languages: javascript:197 markdown:101 json:70 cpp:14 bash:13 python:9 css:7 yaml:2
- subsystems: tests(34,javascript) · site/rebuild-tester(17,javascript) · site/laptop-race-tester(14,javascript) · site/laptop-race-tester(14,javascript) · site/laptop-race-tester(14,javascript) · site/laptop-race-tester(14,javascript) · benchmarks/results(11,javascript) · tools/gate-harness-2026.11.29(6,javascript)
- entrypoints: app/worker.js · site/laptop-race-tester/wb/app/worker.js · site/rebuild-tester/wb-2026.12.19.1145/app/worker.js · site/laptop-race-tester/wb-132/app/worker.js · site/laptop-race-tester/wb-cur/app/worker.js · site/laptop-race-tester/wb-old/app/worker.js · app/app.js · site/rebuild-tester/wb-2026.12.19.1145/app/app.js · (+15 more)
- central files (most depended-on): src/query/query.mjs · src/ingest/delimited.mjs · src/ingest/infer.mjs · src/query/columnar.mjs · site/rebuild-tester/wb-2026.12.19.1145/src/query/query.mjs
- read these guides first: README.md · docs/DEVELOPMENT.md · docs/architecture/BROWSER-VALIDATION.md · docs/architecture/LAYERS.md · docs/architecture/OPEN-DECISIONS.md · docs/architecture/OVERVIEW.md

Depth on demand: `prowl find|def|outline|references <name>`, `search <text>`, `context search "<question>"`, `sketch <ui>`.
<!-- /prowl-agent:map -->
