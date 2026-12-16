# Lumina Agent (VS Code Extension v0.2.0)

**Lumina Agent** brings an autonomous, MCP-enabled AI coding agent and chat workspace directly into your VS Code sidebar—powered by **9Router** or any OpenAI-compatible API endpoint.

## Key Capabilities

- **3 Modes (`Agent` | `Plan` | `Chat`)**:
  - **Agent**: Full workspace toolset (`list_files`, `find_by_name`, `read_file`, `grep_search`, `get_diagnostics`, `git_status`, `update_plan`, `edit_file`, `multi_edit_file`, `write_file`, `delete_file`, `run_command`) + connected MCP tools.
  - **Plan**: Read-only architect mode (`READ_ONLY_TOOLS` + read-only MCP tools) with a 1-click **"Execute Plan in Agent Mode"** handoff.
  - **Chat**: Direct conversation mode compatible with any model.
- **Model Context Protocol (MCP) Support**:
  - Supports both **`stdio`** (local processes) and **Streamable `HTTP/SSE`** MCP servers.
  - Manage servers directly in the **MCP Panel** (plug icon in topbar) or in `.lumina/mcp.json` / `.vscode/mcp.json` / `lumina.mcpServers`.
- **Checkpoints & 1-Click Undo**:
  - Every file edit, creation, or deletion made by the agent in a turn is snapshotted before execution and can be reverted cleanly with **Undo Changes**.
- **Project Rules & Skills**:
  - Automatically loads `AGENTS.md`, `CLAUDE.md`, `.lumina/rules.md`, `.github/copilot-instructions.md`, `.cursorrules`, and `.lumina/skills/*/SKILL.md` / `.agents/skills/*/SKILL.md`.
- **Resilient Engineering**:
  - CRLF/LF-safe `edit_file` & `multi_edit_file` with ambiguity detection, `index: 0` proxy tool-call collision protection, transient retry with backoff (`429`/`502`/`503`/`504`), SSE inactivity watchdog, loop-breaker, context compaction, `@file` autocomplete, and `Ctrl+V` image paste.

## Quick Start

```bash
cd vscode-extension
npm install
npm run build
```

1. Open `vscode-extension` in VS Code and press **`F5`** to launch the Extension Development Host.
2. Click the **Lumina** spark icon in the Activity Bar.
3. Configure your API Base URL (`http://localhost:20128/v1` or hosted 9Router URL) in **Settings**.

## Package `.vsix`

```bash
cd vscode-extension
npm run package
code --install-extension lumina-agent-0.2.0.vsix
```
