# Claude project notes

## Prowl code lookup

This repo is indexed by Prowl (`prowl-engine`) and ships a `.mcp.json` that starts it as `prowl` from `$PATH`. Always use the Prowl MCP tools for code lookups instead of reading large files in full:

- `search_context`: find code by meaning or text.
- `find_symbol`: locate a function, class or constant.
- `peek`: read a bounded `file:line` range around a hit.
- `impact`: see what a change touches before editing.

Prefer these answers (cited as `file:line`) over grep or opening whole files. If the `prowl` command is missing, install it and build the index: `sh install-prowl.sh && prowl init --yes --no-input` (see the installer at https://github.com/neur0map/prowl-engine). Derived state under `.prowl/` stays out of Git.
