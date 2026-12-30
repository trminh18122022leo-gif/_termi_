# MCP_INTEGRATION.md — Termi Local MCP Agent Gateway Integration Guide

Termi includes a built-in **local-first MCP Streamable HTTP server** inside the Electron Main Process. It is designed to let local AI coding agents (such as **Claude Code** and **Codex CLI**) inspect active terminal sessions and propose commands safely under explicit per-agent RBAC and user approval.

## Security Model (Default Deny)

- **Off by default:** The server does not listen until you explicitly enable it in **Settings → Security** or **AI Hub → MCP**.
- **Loopback only:** Binds strictly to `127.0.0.1:<port>` (never `0.0.0.0`, LAN IP, or IPv6 wildcard).
- **DNS rebinding protection:** Rejects any request with a non-loopback `Host` header or disallowed `Origin` header (`403 Forbidden`).
- **Bearer authentication:** Every request requires `Authorization: Bearer <TOKEN>`, verified via SHA-256 + `crypto.timingSafeEqual`. Fresh CSPRNG tokens are generated on each server start unless you opt in to persisting them via OS `safeStorage` (DPAPI on Windows, fail-closed).
- **Per-agent RBAC roles:**
  - `read-only` *(default)*: `list_sessions`, `read_session_output`. Cannot create sessions or send commands.
  - `create-session`: adds `create_session`. Still cannot send commands.
  - `write-with-approval`: `send_command` always pauses until you explicitly approve it in the Termi approval dialog using a **single-use SHA-256 token** bound to `(agentId, sessionId, exactCommand, nonce)`.
  - `write-trusted`: safe commands run directly; `caution` and `destructive` commands still require explicit SHA-256 UI approval.
- **Indirect prompt injection defense:** All `read_session_output` responses pass through `TerminalOutputShield` (`isReplay: true`), strip `OSC 52`, `OSC 8` deceptive hyperlinks, `CSI`/`DCS`/`APC`/Kitty `t=f`/`t=t`, redact secrets, neutralize any spoofed boundary strings, and wrap text in a unique per-response boundary labeled `UNTRUSTED_TERMINAL_OUTPUT_NOT_INSTRUCTIONS`.
- **Redacted audit log:** Every request (`allowed`, `denied`, `approved`, `rejected`, `expired`) is recorded locally in `<userData>/mcp-gateway-audit.json` after scrubbing API keys, Bearer tokens, PEM private keys, URL credentials, passwords, and Termi's own MCP tokens.

## Endpoint & Available Tools

- Endpoint: `http://127.0.0.1:<PORT>/mcp` (Streamable HTTP, JSON-RPC 2.0)
- Supported protocol versions: stateful `initialize` (`2025-11-25`, `2025-06-18`, `2025-03-26`) and stateless `server/discover` (`2026-07-28`), plus `notifications/initialized`, `ping`, `tools/list`, `tools/call`, and `DELETE /mcp`.
- Tools:
  1. `list_sessions` — List active session metadata (no env vars or secrets).
  2. `read_session_output` — Read bounded trailing output (`maxLines`, `maxBytes`) wrapped as untrusted passive data.
  3. `create_session` — Create a new local terminal session (denied for `read-only`).
  4. `send_command` — Send a command string to a running session (RBAC + single-use SHA-256 approval).

## Connecting Claude Code

1. In Termi, open **AI Hub → MCP** and enable the **Local MCP Agent Gateway**.
2. Create an agent profile (e.g., `Claude Code`) with your desired role (`read-only` or `write-with-approval`).
3. Copy the endpoint URL (`http://127.0.0.1:<PORT>/mcp`) and the agent Bearer token.
4. Register via CLI:

```powershell
claude mcp add --transport http termi http://127.0.0.1:<PORT>/mcp --header "Authorization: Bearer <TOKEN>"
```

Or add to `.mcp.json` / `~/.claude.json` (avoid committing tokens to Git):

```json
{
  "mcpServers": {
    "termi": {
      "type": "http",
      "url": "http://127.0.0.1:<PORT>/mcp",
      "headers": {
        "Authorization": "Bearer <TOKEN>"
      }
    }
  }
}
```

## Connecting Codex CLI

1. In Termi, create an agent profile (e.g., `Codex CLI`) and copy its Bearer token into your shell environment:

```powershell
$env:TERMI_MCP_TOKEN = "<TOKEN>"
codex mcp add termi --url http://127.0.0.1:<PORT>/mcp --bearer-token-env-var TERMI_MCP_TOKEN
```

Or configure `~/.codex/config.toml` (or `.codex/config.toml`):

```toml
[mcp_servers.termi]
url = "http://127.0.0.1:<PORT>/mcp"
bearer_token_env_var = "TERMI_MCP_TOKEN"
```

## Caveats

- Because tokens are regenerated on each start by default (unless OS `safeStorage` persistence is enabled), rotate/update your client config after restarting Termi if persistence is turned off.
- If an approval dialog is ignored past the configured timeout (default `60s`), the request fails closed (`expired`) and nothing is written to the PTY.

## OSC 7501 Program Status Hooks (Claude Code)

Termi supports the **OSC 7501 (Program Status Protocol)** (`ESC ] 7501 ; key=value[:...] (BEL | ST)`), introduced by Mitchell Hashimoto (Oct 2026), to display live `running` / `waiting_input` / `done` / `error` badges in tabs, the sidebar, and the Multi-Agent Cockpit.

Per official Claude Code hooks documentation (`code.claude.com`), you can wire `PreToolUse`, `Notification`, and `Stop` command hooks in `~/.claude/settings.json` (or project-scoped `.claude/settings.json`) to emit OSC 7501 sequences directly to the terminal TTY:

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "*",
        "hooks": [
          {
            "type": "command",
            "command": "printf '\\033]7501;state=working:app=claude\\007' > /dev/tty 2>/dev/null || true"
          }
        ]
      }
    ],
    "Notification": [
      {
        "matcher": "",
        "hooks": [
          {
            "type": "command",
            "command": "printf '\\033]7501;state=blocked:kind=permission:app=claude\\007' > /dev/tty 2>/dev/null || true"
          }
        ]
      }
    ],
    "Stop": [
      {
        "matcher": "*",
        "hooks": [
          {
            "type": "command",
            "command": "printf '\\033]7501;state=done:app=claude\\007' > /dev/tty 2>/dev/null || true"
          }
        ]
      }
    ]
  }
}
```

### Verification & Windows Notes

- On **Windows PowerShell**, emit OSC 7501 using `[char]27` and `[char]7`:
  ```powershell
  Write-Host -NoNewline "$([char]27)]7501;state=blocked:kind=permission:app=claude$([char]7)"
  ```
- Termi defaults to **Local sessions only** (`osc7501TrustMode: "local-only"`), so untrusted remote SSH sessions cannot spoof agent statuses unless you opt in under **Settings → Security**.
- **Notification privacy mode** (`aiAgentNotificationPrivacy: true`) is ON by default so OS notifications show only generic localized status text and never leak terminal output, commands, or secrets.
- *Status:* OSC 7501 protocol parsing, trust gating, privacy notifications, and Cockpit UI are verified against real PowerShell sessions under `termi-pty-host.exe`. Automatic injection into `~/.claude/settings.json` is intentionally NOT performed by Termi (`AGENTS.md` §5).

