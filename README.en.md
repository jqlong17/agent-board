# Agent Board

**[中文](README.md) | [English](README.en.md)**

> **Zero-dependency, Git-native, token-efficient multi-agent task board & live monitoring dashboard.**
> Vendor-agnostic by design — orchestrate **Antigravity (Gemini), Cursor, Claude Code, Codex, and Aider** in parallel inside one Git repository with zero merge conflicts.

---

## Live Dashboard Preview (Mock Demo Data)

### 1. Real-Time Task List (`agent-board serve`)
Displays an optional overall progress bar + 5 live KPI cards (**Running Today / In Review / Claimable / Waiting on prerequisites / Done Today**) and a paginated task table with live ticking elapsed timers (powered by SSE + `fs.watch`, zero manual refresh). A `READY` row whose `depends:` ids are not all `DONE` counts only as waiting, not as claimable:

![Live Task Board Dashboard](docs/screenshots/dashboard-tasks.png)

### 2. Multi-Track Goal vs. Reality Comparison (Optional `PROGRESS.json`)
Switch to the comparison tab to inspect per-track completion bars, target definitions, current status, and remaining gaps across Architecture, UI, Interaction, and Data/Contracts. If your repo has no `PROGRESS.json`, this bar and tab stay cleanly hidden:

![Goal vs Progress Comparison](docs/screenshots/dashboard-progress.png)

---

## What Problems Does It Solve?

Running 2–4 AI coding agents in parallel usually hits these walls:

1. **Merge Conflicts Everywhere** — agents unknowingly edit the same files.
   - **Solution**: Every task declares an `Allowed Files` whitelist. `agent-board conflict` blocks overlapping dispatches before work starts, paired with `git worktree` isolation.
2. **Duplicate Claims Under Concurrency** — multiple workers read `BOARD.md` then rewrite it, racing on the same `READY` row (TOCTOU).
   - **Solution**: `agent-board claim` serializes claiming with an OS-level atomic lock (`fs.openSync(..., 'wx')` / `O_CREAT|O_EXCL`), verifies the board + `git worktree list` + per-task lease inside the critical section, then atomically flips `READY→CLAIMED` and appends `events.jsonl`.
3. **Token Burn on Mechanical Checks** — the orchestrator AI wastes thousands of tokens re-reading full boards and verbose test logs every wave.
   - **Solution**: `agent-board check` prints a compact ~100-token summary of counts, `IN_REVIEW` tasks, and `OPEN` feedback.
4. **Opaque Progress & Repeated Friction** — hard to know what is running, how long it took, or what tripped workers up.
   - **Solution**: `agent-board serve` gives a live local web dashboard; workers log friction into `FEEDBACK.md` so the orchestrator continuously improves scripts and templates.
5. **Framework / SDK Lock-In** — mixing models across different IDEs and CLIs is painful.
   - **Solution**: Pure **Git + Markdown + Node.js built-ins** (zero third-party dependencies). Any agent that can read files and run shell commands works out of the box.
6. **Topological deps marked READY anyway** — workers claim downstream cards from prose notes, or collide with in-flight Allowed Files.
   - **Solution**: Machine-readable `depends:A+B` in the note; `agent-board ready` derives `CLAIMABLE` / `BLOCKED` / `WAVE0..N`; `claim` returns `WAITING_ON` until deps are `DONE`, or `FILE_OVERLAP` against active `CLAIMED` whitelists. Ready is computed from the graph — not stored twice.

---

## Author's Best Practice: Antigravity (Gemini) + Cursor

Battle-tested in a multi-language desktop project (35+ tasks merged in a single day, 0 merge conflicts, 100% CI gate pass rate):

- **Chief Architect AI — Antigravity (Gemini)**:
  - Owns **prototyping, interaction design, and technical architecture**. Splits `READY` cards by `docs/ARCHITECT-SKILL.md` (one outcome per card, disjoint allowlists, `conflict` before dispatch);
  - Treats a parent spec as an optional prelude to dispatch: reuse the repo's own spec convention when one exists; otherwise follow `docs/SPEC-TEMPLATE.md`, or split `READY` tasks with no spec. When a spec exists, append the acceptance log after merge;
  - Tracks goal-vs-reality deltas (`PROGRESS.json`), batch-reviews/merges `IN_REVIEW` waves, and resolves `FEEDBACK.md`; run `agent-board ready` after dispatch to verify waves.
- **Parallel Execution Workers — Cursor (2–4 parallel windows)**:
  - Run `agent-board claim --agent <unique-name>` for the next claimable task → develop in isolated `git worktree`s with Red→Green TDD → pass repo gates → mark `IN_REVIEW` with Commit SHA → `claim` again.

```text
Antigravity (Gemini) dispatches READY ─▶ Cursor Workers atomic-claim + build in git worktrees
          ▲                                                    │
          └── Batch review/merge + resolve FEEDBACK ◀── Pass gates (IN_REVIEW) + log friction
```

---

## 1-Minute Quickstart

Requires Node.js ≥ 18 (**zero external dependencies**):

```bash
# 1. Initialize the board, feedback log, worker and architect skills, config, and optional spec template
npx agent-board init

# 2. Launch the live hot-reloading dashboard (default http://127.0.0.1:4310)
npx agent-board serve --port 4310
```

> **Idempotent Auto-Launch on Claim**: You don't even need to start the server manually — the first time any worker runs `agent-board claim --agent <name>`, the CLI probes `127.0.0.1:4310`:
> - **Not running**: acquires an atomic lock, spawns the detached dashboard server, and opens the browser **once**;
> - **Already running**: does nothing (zero duplicate processes or tabs). Pass `--no-open` or `AGENT_BOARD_NO_AUTO_OPEN=1` in headless/CI environments.

Or run directly from a local clone:

```bash
node bin/agent-board.mjs init --dir /path/to/your-repo
node bin/agent-board.mjs serve --board /path/to/your-repo/spec/tasks/BOARD.md --port 4310
```

---

## Copy-Paste Prompts for Your AI Agents

### For Your Chief Architect AI (e.g., Antigravity / Claude / GPT)
> You are the Chief Architect. Read `ARCHITECT-SKILL.md` and follow it when splitting work and merging (`agent-board init` writes that file only when it is missing; the source is `docs/ARCHITECT-SKILL.md` in this package). You maintain `spec/tasks/BOARD.md`, `spec/tasks/FEEDBACK.md`, `spec/tasks/PROGRESS.json`, and a parent spec only when you choose to write one. Workers do not write specs.
> 1. A spec is an optional prelude to task splitting, not a gate. If the repository already has its own spec convention, follow that. If it has none, you may copy `SPEC-TEMPLATE.md` to `spec/YYYY-MM-DD-HHMM-*.md` and reach at least `In Review` before dispatch. You may also dispatch `READY` tasks with no spec.
> 2. One card, one outcome, disjoint `Allowed Files`. Run `agent-board conflict --files <paths>` first, then add the `READY` row and create its branch. If a card must wait until another card is merged, put machine-readable `depends:FIX-09` / `depends:A+B+C` in the note (short ids resolve only when unique). Human prose like “please merge X first” is ignored. Run `agent-board ready` to inspect WAVEs. Leave status `READY`. `claim` prints `WAITING_ON` until deps are `DONE`, or `FILE_OVERLAP` if Allowed Files collide with a `CLAIMED` row.
> 3. Run `agent-board check` each wave for a compact summary, batch-merge `IN_REVIEW` branches, resolve `OPEN` feedback, and update `PROGRESS.json`. If this wave has a parent spec, append the commit SHA, actual scope, and leftovers to its acceptance log. Append only; do not rewrite existing entries.

### For Your Worker Agents (e.g., Cursor / Codex / Claude Code)
> Read `BOARD.md` and `WORKER-SKILL.md`, then loop autonomously:
> 1. Run `agent-board claim --agent <your-unique-name>` (do not hand-edit `BOARD.md` to claim). `CLAIMED <ID> ...` means start work; `WAITING_ON <id>` means a prerequisite is not `DONE` yet; `NO_READY_TASKS` means wait or exit. Use `--json` for scripts.
> 2. In an isolated `git worktree`, edit only `Allowed Files`, run repo verification gates, commit, and update the row to `IN_REVIEW` + Commit SHA.
> 3. If you hit any workflow or contract friction, run `agent-board feedback --task <ID> --agent Cursor --cat <category> --msg <details>`.

---

## CLI Commands

| Command | Description |
| --- | --- |
| `agent-board init [--dir <path>] [--force]` | Scaffold `.agent-board/config.json`, `BOARD.md`, `FEEDBACK.md`, `WORKER-SKILL.md`, `ARCHITECT-SKILL.md`, and `SPEC-TEMPLATE.md` when that file is absent (existing files are kept) |
| `agent-board check [--board <path>] [--feedback <path>] [--json]` | Print compact token-saving status counts, `IN_REVIEW` list, and `OPEN` feedback |
| `agent-board conflict --files <a,b> [--board <path>]` | Check `Allowed Files` overlap against active tasks (supports dir prefixes & `{a,b}` braces) |
| `agent-board ready [--board <path>] [--json]` | Derived ready queue: `CLAIMABLE` / `BLOCKED(deps|files)` / `WAVE0..N` (taskgraph/orbit style — ready is computed, not stored) |
| `agent-board claim --agent <name> [--task <ID>] [--board <path>] [--json]` | **OS-level atomic claim**: only when `depends:` are `DONE` and Allowed Files do not overlap a `CLAIMED` row. Else `WAITING_ON` / `FILE_OVERLAP`; empty → `NO_READY_TASKS` |
| `agent-board feedback --task <id> --agent <name> --cat <cat> --msg <msg>` | Append an `OPEN` feedback entry to `FEEDBACK.md` |
| `agent-board report --task <ID> --event <claimed/submitted/merged> [--agent <name>]` | Append a precise lifecycle event to `.agent-board/events.jsonl` (claim / submit / merge timestamps) |
| `agent-board serve [--port 4310] [--board <path>] [--host 127.0.0.1]` | Start the zero-dep live SSE + `fs.watch` web dashboard |

Example for parallel workers:

```bash
agent-board claim --agent Cursor-1
# CLAIMED FIX-02 branch=worker/fix-02-... card=[fix-02](...)
# or: WAITING_ON FIX-09 task=FIX-11
# or: NO_READY_TASKS

agent-board claim --agent Cursor-1 --json   # machine-readable for scripts / agents
```

---

## Feedback & Contact

Questions, ideas, and PRs are always welcome:
- **GitHub Issues**: Open an issue in this repository
- **Xiaohongshu (小红书)**: Search **`ruskacoffee`** to connect with the author

## Changelog

See [`CHANGELOG.md`](CHANGELOG.md).

## License

[MIT](LICENSE)
