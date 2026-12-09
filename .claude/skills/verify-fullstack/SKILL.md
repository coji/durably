---
name: verify-fullstack
description: Launch the Durably fullstack example (examples/fullstack, React Router 8 + libSQL + /api/durably HTTP handler) on a disposable port and database, drive its web UI with Playwright, and capture screenshots, ARIA snapshots, API and DB evidence. Use to prove a change to @coji/durably, @coji/durably-react, or the example works in the real app (job triggering, SSE progress, run history actions, HTTP API), not just in unit tests.
---

# Verify the fullstack example

The user-facing surface of this repo is a library, so the app that proves it is `examples/fullstack`: one page (`/`) with a job form, live progress over SSE, and a Run History dashboard, backed by the Durably HTTP handler at `/api/durably/*`. Other surfaces (`examples/spa-*` run Durably in the browser with OPFS, `examples/server-*` are Node scripts, `website/` is VitePress docs) are not covered here.

All commands run from the repo root. The harness is one script:

```bash
S=.claude/skills/verify-fullstack/scripts/verify.mjs
node $S launch [run-id] [--skip-build]   # build + start, prints state JSON
node $S doctor <run-id>                  # read-only health check
node $S drive <run-id> <journey> [--headed]
node $S stop <run-id>                    # kill our server, delete instance data, keep evidence
```

Each prints JSON with `"ok": true|false` and exits non-zero on failure. Journeys: `process-image`, `data-sync`, `run-history` (see `features/`).

## Launch

```bash
node $S launch my-check
```

- Runs `pnpm exec turbo run build --filter=example-fullstack...` (builds `@coji/durably`, `@coji/durably-react`, then the app; the app imports the packages' `dist/`, so a source change is invisible until rebuilt). Build output goes to `.verify/fullstack/<run-id>/evidence/build.log`. Pass `--skip-build` only when nothing changed since the last build.
- Starts `react-router-serve ./build/server/index.js` with `NODE_ENV=production`, `HOST=127.0.0.1`, a free random `PORT`, and `DATABASE_URL=file:.verify/fullstack/<run-id>/instance/durably.db` (fresh, empty). `durably.init()` runs migrations and starts the worker at module load; no seed data is needed.
- Ready means: `GET /` contains `Durably - Full-Stack React Router` **and** `GET /api/durably/runs?limit=1` returns a JSON array (the handler answered from the migrated DB). Launch polls for both for 30 s, then prints `url`, `pid`, `port`, `db`, `gitRev`, `gitDirty`.
- Omit the run id to get a timestamped one. Run ids may contain only letters, digits, `.`, `_`, `-` (no `..`), so everything stays under `.verify/fullstack/`. Reusing an id that still has a live instance is refused.
- Readiness also requires that the launched PID owns the port (`lsof`), so a foreign listener on the same port cannot pass. Each probe request times out after 5 s or at the 30 s deadline, whichever is first. If the server exits, is not ready within 30 s, or a check fails (for example `ps` or `lsof` cannot run), launch kills the process it started (only while Node still holds it as an unreaped child), deletes `instance/`, keeps `evidence/`, and exits non-zero. `server.log` gets a timestamped header per launch, and `build.log` one per build (none with `--skip-build`).

Isolation: instances are independent (own port, own DB, own evidence dir), so several can run side by side. The one shared thing is `examples/fullstack/build/`: do not run two `launch` builds at the same time, and an instance keeps serving the bundle it loaded at start, so relaunch after rebuilding. Never drive `pnpm dev` or any server you did not launch with this script; `examples/fullstack/local.db` is the developer's own data.

## Doctor

```bash
node $S doctor my-check
```

Checks, read-only: our PID is alive, the process with that PID has the same start time and command line as at launch (`ps -o lstart=,command=` with `LC_ALL=C TZ=UTC`, so a reused PID is not mistaken for ours and shells with different locales agree), our PID owns the listening port (`lsof`), `/` serves the app title, `/api/durably/runs` answers JSON, the git HEAD is the one recorded at launch, and the DB file exists. Run it first whenever a journey fails oddly. `sameGitRevAsLaunch: false` means you committed or switched branches since launch; `gitDirty` in the state tells you uncommitted changes were part of the build. Neither proves the build matches the current working tree: rebuild (launch again) after editing source.

## Drive

```bash
node $S drive my-check process-image
```

Playwright (`playwright` 1.65 from `packages/durably`'s dev dependencies, headless Chromium from `~/Library/Caches/ms-playwright`) opens a fresh browser per journey. If Chromium is missing: `pnpm --filter @coji/durably exec playwright install chromium`.

Stable handles in this app (all real):

- Tabs: buttons `Image Processing`, `Data Sync`.
- Fields: labels `Filename`, `Width`, `User ID`. Submit buttons `Process Image`, `Start Sync` (text becomes `Submitting...` while the action runs).
- After submit: text `Triggered: <8 chars>`. Result panels: `Waiting to start...`, `Completed!` (with a JSON `<pre>`), `Failed`, `Cancelled`; heading `Logs`.
- Run History: heading `Run History`, button `↻ Refresh`, a table whose rows show `<8 chars>...`, job name, status text, label chips `key=value`; per-row buttons `View`, `Cancel` (non-terminal), `Retrigger` (failed/cancelled), `Delete` (terminal). Pagination `← Previous` / `Page N` / `Next →`, 6 rows per page.
- Details modal: heading `Run Details`, close button `Close run details`, `ID:` followed by the full run ID.

To add a journey, add a function to `journeys` in `scripts/verify.mjs`, reusing `submit`, `historyRow` and `withStatus` (exact Status cell), `openDetails` and `closeDetails` (match a run by full ID), `waitForRuns`, `listRuns`, `fetchRun`, `resultOutput`, `progressPanel`, `readRunFromDb`, and add the feature file in `features/`.

For ad-hoc HTTP checks against the same instance: `curl -s "$URL/api/durably/runs?jobName=data-sync"` (routes in `features/http-api.md`).

## Evidence

Everything lands in `.verify/fullstack/<run-id>/evidence/` (gitignored, survives `stop`):

- `build.log`, `server.log` (server stdout/stderr, including worker errors).
- `build.log` is appended per build (no entry with `--skip-build`); `server.log` is appended by every server started with this run id, with a header per launch.
- `<journey>/<tag>/` per drive attempt, where `<tag>` is `<run-id>-<base36 time>-<drive pid>` (printed as `evidence` in the drive output). A rerun gets a new directory and never overwrites an earlier attempt.
- `<journey>/<tag>/journey.jsonl`: one line per action and observation (inputs used, run IDs, API response, DB rows, console errors, result or failure).
- `<journey>/<tag>/NN-<label>.png` (full-page screenshot) and `NN-<label>.aria.txt` (ARIA snapshot of `<body>`) at each checkpoint; `zz-failure.*` on failure. If Playwright or Chromium fails to start, drive still prints `"ok": false` JSON and records the failure.

Proof standards:

- Drive the real user path: the form and dashboard buttons. Do not call `/api/durably/trigger` to create the run you then claim the UI handled.
- Capture the action and each resulting state (progress, triggered run, completed), not only the final screen. Live progress is short-lived, so `process-image` reads it first and keeps the progress panel's own ARIA snapshot (`02-progress-panel.aria.txt`) as the proof; the full-page `02-progress` capture right after it may already show completion.
- Verify side effects through a second view. Every journey identifies its run by full ID (from the API), opens that exact run's `Run Details`, re-reads it via `GET /api/durably/run`, and reads SQLite directly (`durably_runs`, `durably_run_labels`, `durably_logs`; read-only, 5 s busy timeout). `process-image` and `run-history` also reload the page to prove persistence. Each feature file lists its exact proof.
- Jobs in this example are simulated (delays and random numbers, no network); there is nothing external to mock. `data-sync` fails each item with 10% probability, so assert `synced + failed === 10`, not specific counts.
- Report `consoleErrors` from the drive output; a passing journey with console errors is a finding.

## Cleanup

```bash
node $S stop my-check
```

Sends SIGKILL to the PID recorded at launch only if that PID still has the start time and command line recorded at launch. If the PID is gone, it kills nothing and reports `"killed": false`. If the PID is alive (any `kill -0` result other than "no such process", including a permission error) but belongs to a different process, or `ps` cannot read it, it kills nothing, keeps `instance/`, and exits with `"ok": false`. When you have confirmed the launched server is gone (for example after a reboot) and the PID now belongs to something else, delete `.verify/fullstack/<run-id>/instance` by hand; never kill that PID. SIGKILL because `react-router-serve` does not exit on SIGTERM while Durably's worker timers run. After a kill, or when the process had already exited, it deletes `instance/` (DB, state) and keeps `evidence/`. Run it after every attempt, including failed ones. Never `pkill node` or kill by port. To discard old evidence: `rm -rf .verify/fullstack/<run-id>` once its instance is stopped.

## Feature map

`features/README.md` indexes the user-facing features with their journeys and proof. Read the matching feature file before driving; a proof that exercises one entry point is incomplete when the map lists others.
