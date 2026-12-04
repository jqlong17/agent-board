# agent-board

Zero-dependency Node ESM CLI for multi-agent task boards: parse `BOARD.md` / `FEEDBACK.md`, detect Allowed-Files conflicts, and keep the claim → verify → review loop cheap on tokens.

## Quickstart (1 minute)

```bash
# from this package
node bin/agent-board.mjs init --dir /path/to/repo
node bin/agent-board.mjs check --board /path/to/repo/BOARD.md
node bin/agent-board.mjs conflict --files src/a.ts,src/b.ts --board /path/to/repo/BOARD.md
node bin/agent-board.mjs serve --board spec/tasks/BOARD.md
node --test test/*.test.mjs
```

`init` writes `BOARD.md`, `FEEDBACK.md`, `WORKER-SKILL.md`, and `.agent-board/config.json` (with `hooks.preDispatch` / `hooks.verifyCmd` / `hooks.postWave` reserved for later waves). Existing files are kept unless you pass `--force`.

`serve` starts a zero-dep live dashboard (HTML + `/api/board` + SSE `/events`) that hot-reloads when the board directory changes. Default bind is `http://127.0.0.1:4310`.

## Commands

| Command | Purpose |
| --- | --- |
| `init [--dir] [--force]` | Scaffold board + feedback + worker skill + config |
| `check [--board] [--feedback] [--json]` | Compact status summary (or JSON) for a single AI inspect pass |
| `conflict --files a,b [--board]` | Exit `1` if candidates overlap READY/CLAIMED Allowed Files |
| `feedback --task --agent --cat --msg [--suggest]` | Append an `OPEN` feedback row |
| `serve [--port] [--host] [--board]` | Live hot-reload monitoring page for the board |
| `--help` / `-h` | Print usage |

Exit codes: `0` ok, `1` conflicts found, `2` usage / unknown command / missing inputs / invalid port.

## Core v0.1 scope

- Pure parsers in `src/board.mjs` and `src/conflict.mjs` (no Notta imports).
- CLI entry `runCli(argv, { cwd, stdout, stderr })` for unit tests and embedding.
- Config hooks are placeholders only — Spec/Memory adapters land in a later `--with-*` wave.

## Use with Cursor / Claude / Codex / Antigravity

1. Ask the agent to run `agent-board check --json` and plan from the compact payload.
2. Before claiming, run `agent-board conflict --files <whitelist>` against the live board.
3. After a stuck wave, append `agent-board feedback --task … --cat … --msg …` so the lead AI can batch-process `OPEN` rows.

Keep Allowed Files disjoint across READY/CLAIMED rows; the conflict detector exists to fail fast when they are not.
