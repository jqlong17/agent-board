# Changelog

## [0.2.1] — 2026-12-04

### Fixed
- Dashboard / `ready` treat `.agent-board/locks/*.lock` as live **RUNNING** even when BOARD was rewritten back to `READY` (lease overlay)

## [0.2.0] — 2026-12-04

### Added
- `agent-board ready [--json]`: derived ready queue (`CLAIMABLE` / `BLOCKED(deps|files)` / `WAVE0..N`)
- Claim-time `FILE_OVERLAP` when Allowed Files intersect an active `CLAIMED` row
- Richer `depends:` parsing: `A,B`, `A+B`, `|`, unique short-id suffix resolution; prose after tokens ignored

### Changed
- `agent-board check` also prints the ready / wave summary

## [0.1.0]

Initial public CLI: `init` / `check` / `conflict` / `claim` / `feedback` / `report` / `serve`, atomic claim lock, dashboard KPI for waiting-on-depends.
