# ROADMAP.md — Termi 4-Phase Development Plan

## Phase 1 — Foundation, Terminal Core & Premium Apple-Inspired Interface *(Completed)*
- Hardened Electron + React + TypeScript + `xterm.js` v6 + `node-pty` monorepo
- Real PTY sessions, shell discovery, tabs, recursive horizontal/vertical split panes, bounded queues & backpressure, owned-PID cleanup
- WebGL2 GPU renderer + tested DOM fallback, Unicode 11 / UTF-8 / Vietnamese / IME support
- Apple Design + Graphite Glass design system, Themer-inspired theme engine (7 built-in themes + JSON import/export), Clean/Focus/Reduced-Motion/Performance modes
- IntelliSense-ready OSC 133/633/7 shell integration foundation (session-only, reversible)
- Cross-platform adapters, GitHub Actions CI workflow, Electron Builder packaging config, Vitest + Playwright E2E + real benchmarks

## Phase 2 — IDE-Quality IntelliSense & Command Intelligence
- Wire `CompletionProvider` pipeline to Phase 1 `ShellInputContext` (command specs, subcommands, flags, git refs, paths, package scripts, history)
- Floating Apple-inspired autocomplete popover with keyboard ownership arbitration, `AbortSignal` cancellation, and automatic suspension on secret prompts & alternate-screen TUIs
- Command documentation & inline flag explainers (`tldr`-style local knowledge)
- Enhanced cross-platform Zsh/Fish session-only shell integration scripts and verified macOS/Ubuntu CI execution

## Phase 3 — Workflows, Environments, Git, SSH & GPG
- Automation Studio (explicitly approved, never auto-executed workflows)
- Developer Tool Store, Environment/Runtime Manager (`mise`/Node/Python/etc.), Library Manager, and Project DNA inspector
- Git Center with commit signing integration, SSH Key & Host Manager, GPG Key Manager backed by OS credential vaults (`safeStorage` / `ssh-agent` / `gpg-agent`)

## Phase 4 — AI Agent Hub, MCP, Skills, Plugins & Release Distribution
- AI Agent Hub with strict prompt-injection boundaries and mandatory human approval for command execution
- MCP server, Skills, and extensible Plugin host with scoped permissions
- Signed release pipelines, optional OS-sanctioned default-terminal integration (opt-in, reversible, enterprise-policy compatible), and memory/startup optimization below 200 MB
