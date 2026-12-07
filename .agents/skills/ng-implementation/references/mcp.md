# Angular CLI MCP Server

Run with `npx -y @angular/cli mcp`. Gives the assistant docs search, best-practice guides and project tooling.

## Setup

Add the server block to the client's MCP config. If the file exists, merge: never overwrite other servers.

```json
{
  "mcpServers": {
    "angular-cli": { "command": "npx", "args": ["-y", "@angular/cli", "mcp"] }
  }
}
```

`ng new --ai-config <client>` writes this block for the client (`.mcp.json` for `claude-code`); the merge rule above applies to a file that exists.

## Client config files

One table for every MCP server of this package (Angular CLI above, `ag-mcp` below).

| Client            | File                        | Root key                          |
| ----------------- | --------------------------- | --------------------------------- |
| VS Code + Copilot | `.vscode/mcp.json`          | `servers` (add `"type": "stdio"`) |
| Claude Code       | `.mcp.json` in project root | `mcpServers`                      |
| Cursor            | `.cursor/mcp.json`          | `mcpServers`                      |
| Gemini            | `.gemini/settings.json`     | `mcpServers`                      |

## AG Grid server (`ag-mcp`)

Block for the same files, with the root key of the table: `{ "mcpServers": { "ag-mcp": { "command": "npx", "args": ["ag-mcp"] } } }`. Usage and prompts: skill `ng-ag-grid`.

## Default tools (Angular CLI 22.3)

| Tool                        | Use                                                      |
| --------------------------- | -------------------------------------------------------- |
| `search_documentation`      | Search angular.dev                                       |
| `get_best_practices`        | Angular Best Practices Guide                             |
| `list_projects`             | Apps and libraries from `angular.json`                   |
| `run_target`                | Run a target of `angular.json`                           |
| `devserver_start`           | Start the dev server                                     |
| `devserver_stop`            | Stop the dev server                                      |
| `devserver_wait_for_build`  | Wait until the dev server has finished a build           |
| `onpush_zoneless_migration` | Plan for migrating to OnPush (prerequisite for zoneless) |
| `ai_tutor`                  | Interactive tutor                                        |

## Experimental tools (`-E <tool>`)

The list is empty in 22.3. A later release may name experimental tools: enable one with `-E <tool>`.

## Options

- `--root <dir>` — allowed root directory for filesystem access and workspace discovery; repeat for more roots
- `--read-only` — only tools that do not modify the project
- `--local-only` — only tools that work offline
- `-E <tool>` — enable an experimental tool, e.g. `"args": ["-y", "@angular/cli", "mcp", "--read-only", "-E", "<tool>"]`
