# Sync user data

A user enters a User ID and starts a sync. The run syncs 10 simulated items with live progress and reports how many synced and failed. Submitting again for the same user while a sync is still active reuses that run instead of starting a second one.

## Sub-features

- `sync-submit` triggers `data-sync` with label `userId=<id>`, `concurrencyKey: data-sync:<id>`, `coalesce: 'active'`.
- `sync-coalesce` returns the existing pending or leased run for the same user instead of creating another.
- `sync-scoped-tracking` the progress panel follows the user's run through `useJob({ scope: { labels: { userId } } })`.
- `sync-result` shows `Completed!` with `{ synced, failed }` and the log `Sync complete: N synced, M failed`.

## How to get to it (user POV)

- Open `/`, choose the `Data Sync` tab, edit `User ID` (default `user_123`), and choose `Start Sync`.

## Driving it with verify.mjs

Preconditions:

- `doctor <run-id>` reports `"ok": true`.

- **Submit.** Run `node .claude/skills/verify-fullstack/scripts/verify.mjs drive <run-id> data-sync`. The journey chooses `Data Sync`, fills `User ID` with `verify-user-<tag>`, chooses `Start Sync`, and waits for the action response. `Triggered: <8 chars>` appears.
- **Resubmit while active.** It chooses `Start Sync` again immediately. `Triggered:` shows the same 8 chars, and `GET /api/durably/runs?jobName=data-sync&label.userId=verify-user-<tag>` returns exactly one run whose ID starts with those 8 chars. Checkpoint `01-resubmitted`.
- **Result.** `Completed!` appears within 20 s with `synced + failed === 10`, and the log line `Sync complete: <synced> synced, <failed> failed` is visible. Checkpoint `02-completed`.
- **History.** The row with chip `userId=verify-user-<tag>` shows `completed`; `Run Details` for that exact ID shows `Status: completed`. Checkpoint `03-details`.
- **Proof.** `GET /api/durably/run?runId=<id>` returns the same `synced` count and `labels.userId`, and `durably_runs` has the run as `completed`. Recorded as `second-view` in `journey.jsonl`.

## Gotchas

- Each item fails with 10% probability, so `failed` is usually 0 or 1 and a `warn` log `Failed to sync item: item-N` may appear. Assert the sum.
- The resubmit only coalesces while the first run is still pending or leased (about 1.5 s). If the machine is slow enough that the first run finished before the second submit, a second run is correct behavior and the journey reports `resubmit must reuse the active run (did the first run finish before the second submit?)` with both IDs and statuses; rerun once before calling it a bug, and check `server.log`.
- Reusing a `userId` across attempts on the same instance mixes runs; the journey's unique tag prevents this. Do the same in manual checks.
- The `Triggered:` text is from the last action response; read it only after the POST to `*.data` returns.
