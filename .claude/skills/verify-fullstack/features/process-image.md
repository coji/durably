# Process an image

A user enters a filename and width, submits the Image Processing form, watches the run move through download, resize and upload with a progress bar and log lines, and sees the resulting CDN URL. The run then appears as `completed` in Run History and survives a page reload.

## Sub-features

- `image-submit` triggers a `process-image` run through the page's server action with label `source=server`.
- `image-progress` shows `Waiting to start...`, then a progress bar `n/3` with the step message, streamed over SSE.
- `image-result` shows `Completed!` with `{ url, size }` and a `Logs` panel.
- `image-history` lists the run in Run History with status, label, step count, and details.

## How to get to it (user POV)

- Open `/`. The `Image Processing` tab is selected by default; choose it explicitly after using `Data Sync`.
- Edit `Filename` and `Width` (100 to 4000), then choose `Process Image`.

## Driving it with verify.mjs

Preconditions:

- `doctor <run-id>` reports `"ok": true`.

- **Open form.** Run `node .claude/skills/verify-fullstack/scripts/verify.mjs drive <run-id> process-image`. The journey loads `/`, waits for heading `Durably - Full-Stack React Router`, and chooses `Image Processing`. Checkpoint `01-initial`.
- **Submit and progress.** It fills `Filename` with `verify-<tag>.jpg`, `Width` with `1024`, chooses `Process Image`, and waits for the POST to `*.data`. Immediately after, the live progress panel (not the table) appears within 10 s; its own ARIA snapshot, saved as `02-progress-panel.aria.txt`, must contain `1/3`, `2/3`, or `3/3`. Checkpoint `02-progress` (full page, best effort).
- **Triggered run.** Text `Triggered: <8 chars>` appears, and `GET /api/durably/runs?jobName=process-image` has a run with that filename whose ID starts with those 8 chars. Checkpoint `03-triggered`.
- **Result.** `Completed!` appears within 20 s; its JSON has `url` equal to `https://cdn.example.com/1024/verify-<tag>.jpg`. The `Logs` panel contains `Uploaded to: <that url>`. Checkpoint `04-completed`.
- **History and details.** A `process-image` row with the 8-char prefix shows `completed`. The journey opens `Run Details` for matching rows until `ID:` equals the full ID; its `Status:` is `completed`. Checkpoint `05-details`.
- **Persistence.** After reload, the same exact-ID details still show `completed`. Checkpoint `06-after-reload`.
- **Proof.** `GET /api/durably/run?runId=<id>` returns `status: completed` and the same `output.url`; `durably_runs` has `job_name = process-image`, `status = completed`; `durably_run_labels` has `source=server`. All recorded in `journey.jsonl` as `second-view`. The drive output has `"ok": true` and an empty `consoleErrors`.

## Gotchas

- The progress panel is only rendered while the run is `leased` (about 1.5 s). The journey reads it right after submit, before any API call or capture; on a very slow machine the run can still finish first and the journey fails at the progress step. Rerun once, then check `server.log` before calling it a bug.
- Step outputs are deleted when the run completes (`preserveSteps` default `false`), so `Run Details` shows no `Steps` list and `GET /api/durably/steps` returns `[]`. The table's `Steps` column (`3`) comes from the run's completed step count. Do not treat an empty steps list as failure.
- `size` is random (based on a random download size). Assert `url`, not `size`.
- `process-image` runs created within the same ~1 s window share the 8-character ID prefix the table shows. Identify the run by its filename via the API, then match the full ID in `Run Details`.
