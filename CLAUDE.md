# Claude project notes

## Prowl MCP Tools
Each core repository has a pre-configured MCP server (`prowl_<repo_name>`, e.g., `prowl_lfcp_workbench`, `prowl_js_modules`, `prowl_knowledge_base`).
- **Best use cases (90% token savings):** Use `find` (by exact symbol name), `read_symbol`, `find_references`, `get_context`, and `outline` on modular source files (`src/`, `app/`) for bounded `file:line` lookups.
- **Avoid `outline` on large built bundles** (such as `lfc-pack.js` or `memory-compression.js`); use `find` by symbol name or `outline` on `src/` files instead.
- **Query code identifiers, not feature prose:** Search for concrete function/module names (`expandBlob`, `packBlock`) rather than descriptive phrases.
- **Use Grep for literal path/script references:** Static dependency graphs and `search_context` rank by symbol/filename rather than literal path strings - use Grep directly to find `<script>`, `importScripts()`, or dynamic path references (`"core.js"`).
