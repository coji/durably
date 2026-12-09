# HTTP API

The example exposes the Durably HTTP handler at `/api/durably/*` with no authentication (public demo). A client can trigger jobs, read runs and steps, stream updates over SSE, cancel, retrigger, and delete runs. The React hooks in the page use the same endpoints.

## Sub-features

- `api-trigger` `POST /trigger` with `{ jobName, input, labels?, concurrencyKey?, coalesce?, idempotencyKey? }` returns `{ runId, disposition, status }`.
- `api-read` `GET /run?runId=`, `GET /runs?jobName=&status=&label.<key>=&limit=&offset=`, `GET /steps?runId=`.
- `api-stream` `GET /subscribe?runId=` and `GET /runs/subscribe?jobName=` are SSE streams.
- `api-control` `POST /cancel?runId=`, `POST /retrigger?runId=`, `DELETE /run?runId=`.

## How to get to it (user POV)

- Any HTTP client against `<url>/api/durably/...`, where `<url>` is the `url` from `launch`.

## Driving it with verify.mjs

Preconditions:

- `doctor <run-id>` reports `"ok": true`. Set `URL=$(jq -r .url .verify/fullstack/<run-id>/instance/state.json)`.

- **Trigger.** Run `curl -s -X POST "$URL/api/durably/trigger" -H 'content-type: application/json' -d '{"jobName":"process-image","input":{"filename":"api.jpg","width":400},"labels":{"source":"api"}}'`. Response is `{"runId":"<ulid>","disposition":"created","status":"pending"}`.
- **Read.** After about 2 s, `curl -s "$URL/api/durably/run?runId=<ulid>"` returns `status: completed`, `output.url: https://cdn.example.com/400/api.jpg`, `labels: {"source":"api"}`. `curl -s "$URL/api/durably/runs?label.source=api"` contains it.
- **Delete.** `curl -s -o /dev/null -w '%{http_code}' -X DELETE "$URL/api/durably/run?runId=<ulid>"` prints `200`; a following `GET /run` prints `404`.
- **Proof.** Save the commands, status codes, and bodies under `.verify/fullstack/<run-id>/evidence/http-api/`. Confirm the run also appears in the page's Run History (UI second view) before deleting it.

## Gotchas

- `jobName` is the job's defined name (`process-image`, `data-sync`, `import-csv`), not the registry key (`processImage`). A registry key returns `404 {"error":"Job not found: processImage"}`.
- `import-csv` has no UI form; the API is its only entry point. Its input is `{ filename, rows: [{ id, name, email, amount }] }`; negative `amount` rows count as `failed`.
- `GET /steps` returns `[]` for terminal runs because step outputs are cleaned up (`preserveSteps: false`).
- SSE endpoints keep the connection open and send nothing while idle; use `curl -N` with a time limit and trigger a run during the window.
