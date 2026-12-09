# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Durably is a step-oriented batch execution framework for Node.js and browsers. It enables resumable batch processing with minimal dependencies using only SQLite for persistence. The same job definition code runs in both environments - Node.js uses better-sqlite3/libsql, browsers use SQLite WASM with OPFS backend.

## Documentation

### Documentation to keep in sync with API changes

When changing public API, update: both `llms.md` files (`packages/durably/docs/`, `packages/durably-react/docs/`), website API reference (`website/api/`), and example apps (`examples/`). Run `/doc-check` after to catch misses.

### Architecture Decision Records (ADRs)

Significant architectural decisions are recorded in `docs/adr/`. Write an ADR when:

- Alternative approaches were considered and rejected
- The decision would prompt "why is it done this way?" later
- The change is structural, not just incremental

Workflow: create the ADR as `proposed` while exploring the decision. Before opening the implementation Draft PR, check for a relevant `proposed` ADR already on `main`; create one if the decision needs an ADR and none exists. Set the ADR and index entry to `accepted` in the PR that completes the decision, and reference it from that PR's description. Merging that PR publishes the accepted decision to `main`; do not open a follow-up PR just to change its status. A proposal-only PR must leave the ADR and index entry as `proposed`.

### Generated Files

These files are generated from source — never edit directly:

```bash
pnpm --filter durably-website generate:llms    # website/public/llms.txt ← packages/*/docs/llms.md
node website/scripts/generate-og-image.js      # website/public/og-image.png
```

Regenerate `llms.txt` after editing any `llms.md`. Regenerate the OG image whenever the tagline or feature descriptions change.

## Core Concepts

- **Job**: Defined via `defineJob()` and registered via `jobs` option (or `.register()`), receives a step context and payload
- **Step**: Created via `step.run()`, each step's success state and return value is persisted (cleaned up on terminal state by default, see `preserveSteps`). `step.all()` joins concurrent named steps and replays completed branches; use `attempt.log` for branch-specific logs.
- **Run**: A job execution instance, created via `trigger()` (returns `TriggerResult` with `disposition`: `'created' | 'idempotent' | 'coalesced'`), always persisted as `pending` before execution. Use `coalesce: 'skip'` or `coalesce: 'queue'` to reuse an existing pending run with the same `concurrencyKey` (or create one trailing pending run when only a leased run exists; both modes are behaviorally equivalent aliases in this release). Use `coalesce: 'active'` to reuse a same-job pending, valid leased, or waiting run (in that order), and create a new pending run only when none exists.
- **Scoped React tracking**: SPA and client `useJob` accept `scope.labels`, `triggerOptions`, and expose `isResolving`. Scoped lookup prefers leased, then pending, then waiting runs; matching trigger, coalesced, and leased events are followed. Scope labels and trigger labels are supplied independently.
- **Durable waits**: `step.prepareWait(name, { metadata?, timeoutMs? })` persists an input address and optional fixed deadline before external work; `step.waitFor(wait)` suspends at a sequential job boundary and returns a signal or timeout result. `durably.signal(wait.id, payload, { signalId })` resumes the same run by checkpoint replay. Waiting releases worker capacity and concurrency-key exclusion. Direct and run-authorized HTTP wait queries expose lifecycle timestamps and separate external-input and execution-slot wait times. HTTP signal delivery distinguishes accepted, duplicate, conflicting, and expired inputs.
- **Worker**: Polls for pending runs and executes them (sequentially by default, or concurrently via `maxConcurrentRuns`)
- **waitForRun**: `durably.waitForRun(runId, options?)` waits for a run to reach terminal state, with `timeout`, `onProgress`, `onLog` callbacks. Uses events with storage polling fallback

## Key Design Decisions

- **ESM-only**: This library is ESM-only. CommonJS is not supported. Always use top-level `await` for async initialization (e.g., `await durably.migrate()`). Do not wrap in async IIFE or Promise chains.
- Single-threaded execution, no parallel run processing in minimal config
- No automatic retry - failures are immediate and explicit (`retrigger()` creates a fresh run with a new ID and returns it)
- Dialect injection pattern - Kysely dialect passed to `createDurably()` to abstract SQLite implementations
- Event system for extensibility (`run:leased`, `run:complete`, `run:fail`, `step:*`, `log:write`)

## Database Schema

Seven tables: `durably_runs`, `durably_run_labels`, `durably_steps`, `durably_step_attempts`, `durably_waits`, `durably_logs`, `durably_schema_versions`. Key fields:

- Runs have: `status` (pending/leased/waiting/completed/failed/cancelled), `idempotency_key`, `concurrency_key`, `lease_owner`, `lease_expires_at`, `lease_generation` (fencing token)
- Steps have: `status` (completed/failed/cancelled), `output` (JSON), indexed by `run_id` and `index`; completed steps have a partial unique index on `(run_id, name)`
- Step attempts have an ID, step identity, lease generation, start/confirmed completion times, status, and application-owned JSON metadata. Attempts survive `preserveSteps: false` cleanup and are removed with their run.
- Waits have an optional fixed deadline, immutable signal/timeout outcome, suspension and first-resume timestamps, and derived input-wait and execution-slot-wait durations. Wait history survives step cleanup and is deleted with its run.

## Configuration Defaults

- `pollingIntervalMs`: 1000ms
- `leaseRenewIntervalMs`: 5000ms
- `leaseMs`: 30000ms (lease duration; expired leases are reclaimed)
- `preserveSteps`: false (deletes step output data when runs reach terminal state)
- `maxConcurrentRuns`: 1 (concurrent runs per worker; increase for I/O-bound jobs)
- `retainRuns`: undefined (no automatic cleanup; set e.g. `'30d'` to auto-delete terminal runs)

## Browser Constraints (by design)

- Single tab usage assumed (OPFS exclusivity)
- Background tab interruptions handled via lease expiry recovery
- Requires Secure Context (HTTPS/localhost) for OPFS

## Publishing

リリース準備 PR をマージして main の CI が通ったら、GitHub Actions の **Release** workflow を `main` から手動実行する。バージョンは `v` を付けずに入力する。両パッケージを npm Trusted Publishing (OIDC) で公開したあと、workflow が GitHub Release とタグを作る。初回設定と再実行手順は [docs/releasing.md](docs/releasing.md) を参照。

## Git Workflow

- **main ブランチへの直接コミット・push は禁止。** 必ず feature ブランチを切って PR を作成すること。
- リリース準備（version bump, changelog）も PR 経由で行う。

## Development Toolchain

Use Node.js 24 and pnpm 12; exact versions and the managed runtime are declared in the root `package.json`. CI uses `pnpm/setup` and a frozen lockfile install. `pnpm deps:outdated` includes GitHub Actions; `pnpm deps:update:actions` updates their pinned SHAs.

Type checking uses native TypeScript 7 installed as `@typescript/native`. The `typescript` alias provides the official TypeScript 6 compatibility API for tsup, React Router tooling, and import organization. Keep both declarations in examples.

## Development Commands

```bash
pnpm validate      # Format check, lint, typecheck, tests
pnpm test          # Run all tests (Docker or external PostgreSQL required)
pnpm format        # Check formatting
pnpm format:fix    # Fix formatting
pnpm lint:fix      # Fix lint issues
```

### PostgreSQL Tests

PostgreSQL tests (`*.postgres.test.ts`) run alongside SQLite tests in `pnpm test`.
Testcontainers automatically starts/stops a PostgreSQL container — Docker must be running.

Set `DURABLY_TEST_POSTGRES_URL` to use an external PostgreSQL instance instead of Testcontainers.

## Codex CLI for Research & Consultation

When stuck or needing up-to-date information about external services, use Codex CLI (`codex exec`) to consult GPT. Codex can perform web searches, making it especially useful for real-time information like Vercel configuration, latest library APIs, or deployment troubleshooting.

```bash
codex exec "your question or prompt here"
```

- Run in the background and check results later for non-blocking workflow
- Include relevant codebase context in the prompt for better answers
- Useful for research, design consultation, and debugging — not just search
- **During `/review` and `/simplify`**: Run `codex exec` in parallel with the review agents to get a second opinion on the diff. Pass the diff content and ask for code quality feedback, potential issues, or improvement suggestions

## Development Workflow

Use the non-takt `spec-implement-accept` skill and `docs/workflow/code-review.md` for issue implementation and the Draft-to-Ready review gate. The `.takt/` files are legacy and are not an active workflow; do not invoke takt for new work.

## Skills

- **release-check** - Pre-release integrity check for API changes and spec updates (`.claude/skills/release-check/`)
- **doc-check** - Documentation update checklist after API changes (`.claude/skills/doc-check/`)
- **spec-implement-accept** - Non-takt implementation workflow that opens a Draft PR, runs the blocker review/fix loop, and marks Ready only after the final gate (`.claude/skills/spec-implement-accept/`)
- **verify-fullstack** - Launch `examples/fullstack` on a disposable port and DB, drive it with Playwright, and capture UI, API, and DB evidence (`.claude/skills/verify-fullstack/`)
- **code-review** - Codex eight-perspective read-only review track used by the Draft-to-Ready gate (`.agents/skills/code-review/`)

The local agent factory (formerly `examples/local-agent-loop`) now lives in [coji/durably-factory](https://github.com/coji/durably-factory), with its `factory` skill.

The reviewer topology, blocker rules, convergence limits, and Ready gate are defined in
`docs/workflow/code-review.md`.
