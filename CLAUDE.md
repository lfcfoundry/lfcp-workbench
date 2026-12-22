# Claude project notes

## Prowl MCP Tools
Each core repository has a pre-configured MCP server (`prowl_<repo_name>`, e.g., `prowl_lfcp_workbench`, `prowl_js_modules`, `prowl_knowledge_base`).
- **Best use cases (90% token savings):** Use `find` (by exact symbol name), `read_symbol`, `find_references`, `get_context`, and `outline` on modular source files (`src/`, `app/`) for bounded `file:line` lookups.
- **Avoid `outline` on large built bundles** (such as `lfc-pack.js` or `memory-compression.js`); use `find` by symbol name or `outline` on `src/` files instead.
- **Query code identifiers, not feature prose:** Search for concrete function/module names (`expandBlob`, `packBlock`) rather than descriptive phrases.
- **Check string references for dynamic/script dependencies:** Static dependency graphs miss `<script>`, `importScripts()`, and string-loaded files - pair `analyze_change` with `search_context` for the filename (`"core.js"`).
