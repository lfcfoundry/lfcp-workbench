# Claude project notes

## Prowl MCP Tools

Each repository has a pre-configured MCP server (`prowl_<repo_name>`, e.g., `prowl_lfcp_workbench`, `prowl_js_modules`, `prowl_knowledge_base`). Always use `find`, `search_context`, `read_symbol`, `find_references`, `get_context`, `outline`, and `analyze_change` on the target repo's MCP server for bounded `file:line` lookups instead of reading large files in full.
