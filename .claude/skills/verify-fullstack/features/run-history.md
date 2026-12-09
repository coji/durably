# Manage run history

The Run History panel lists the latest runs across all jobs with live updates, and lets a user inspect a run, cancel an active run, start a fresh run from a failed or cancelled one, and delete a finished run.

## Sub-features

- `history-live` new and changing runs appear without reload (first page subscribes over SSE).
- `history-view` `View` opens `Run Details` with ID, job, status, labels, created time, progress, error, output, input.
- `history-cancel` `Cancel` on a pending or leased run makes it `cancelled`.
- `history-retrigger` `Retrigger` on a failed or cancelled run creates a new run with a new ID and the same input and labels.
- `history-delete` `Delete` on a terminal run removes it from the list, the API, and the DB.
- `history-paging` `← Previous` / `Next →` page through runs 6 at a time; `↻ Refresh` reloads.

## How to get to it (user POV)

- Open `/`; the panel is on the right (below the form on narrow screens). Row buttons appear by status: `View` always, `Cancel` when not terminal, `Retrigger` when failed or cancelled, `Delete` when terminal.

## Driving it with verify.mjs

Preconditions:

- `doctor <run-id>` reports `"ok": true`.

- **Create an active run.** Run `node .claude/skills/verify-fullstack/scripts/verify.mjs drive <run-id> run-history`. The journey starts a data sync for `verify-cancel-<tag>`.
- **Cancel.** It chooses `Cancel` in the row with chip `userId=verify-cancel-<tag>` within 5 s. That row shows `cancelled`. Checkpoint `01-cancelled`. `View` gives the full ID.
- **Retrigger.** It chooses `Retrigger` in the cancelled row. `GET /api/durably/runs?jobName=data-sync&label.userId=verify-cancel-<tag>` returns a second run with a different ID, and the table shows two rows with that chip. Checkpoint `02-retriggered`.
- **Delete.** It chooses `Delete` in the cancelled row. That row detaches and one row with the chip remains. Checkpoint `03-deleted`.
- **Proof.** `GET /api/durably/run?runId=<cancelled id>` returns 404 and `durably_runs` has no row for it. Recorded as `deleted` in `journey.jsonl`.
- **Not scripted yet:** `history-paging` (needs more than 6 runs) and a `failed` run's `Retrigger` (no job in this example fails on demand). Verify paging manually by running journeys until `Next →` is enabled; report failed-run retrigger as unreachable with this example's jobs.

## Gotchas

- Run IDs are ULIDs: runs created within about 256 ms share the first 8 characters, which is all the table shows. A retriggered run is created right after the click and can share the prefix with the run it came from. Identify rows by label plus status.
- `Cancel` must be chosen while the sync is still running (about 1.5 s). If the run completes first, the button disappears and the journey fails at the click; rerun.
- After `Delete`, the details modal closes and the list refreshes; another journey's runs may shift onto the first page.
- Only the first page receives live updates; on page 2 and later use `↻ Refresh`.
