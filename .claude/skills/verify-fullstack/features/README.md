# Fullstack example verification map

This directory is the maintained source for verifying the user-facing behavior of `examples/fullstack`. Read this index before driving the app, then use the matching feature file as the recipe.

## Baseline preconditions

- Launch with `node .claude/skills/verify-fullstack/scripts/verify.mjs launch <run-id>` from the repo root. It builds the packages and the app, then serves them on `http://127.0.0.1:<random port>` with an empty DB at `.verify/fullstack/<run-id>/instance/durably.db`.
- Run `node .claude/skills/verify-fullstack/scripts/verify.mjs doctor <run-id>` and require `"ok": true`.
- No seed data exists or is needed; every journey creates the runs it inspects.
- Never drive an instance that was not started by this verification run (not `pnpm dev`, not `examples/fullstack/local.db`).

## Driving conventions

- Browser actions go through `node .claude/skills/verify-fullstack/scripts/verify.mjs drive <run-id> <journey>`; each journey opens a fresh headless browser at `/`.
- Prefer accessible names and visible text (`getByRole`, `getByLabel`) over CSS selectors.
- Each journey invocation uses a unique tag (`<run-id>-<base36 time>-<drive pid>`) in its filename or `userId`, so repeated or failed attempts on the same instance do not collide.
- Get the full run ID from the API, then open `Run Details` for rows whose 8-character prefix matches until the modal shows that exact ID. The table shows only the first 8 characters of a ULID, which runs created within the same ~1 s window share.
- HTTP checks use `curl` against the `url` printed by `launch`.

## Proof and skip reporting

- UI proof: screenshots and ARIA snapshots at each checkpoint in `.verify/fullstack/<run-id>/evidence/<journey>/<tag>/` (one directory per attempt).
- Mutation proof: a second view of the stored state, via `GET /api/durably/run`, the SQLite DB, or a page reload.
- Record the journey name and run IDs (`journey.jsonl` does this) with every artifact.
- Report a journey that could not reach a state with the attempted command and the unmet precondition. Do not report a skipped entry point as verified through a different path.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior, then exactly four H2 sections: `Sub-features`, `How to get to it (user POV)`, `Driving it with verify.mjs`, `Gotchas`.

## Features

- [Process an image](./process-image.md): form submit, live progress, completed output and logs, persisted history row and details. Journey `process-image`.
- [Sync user data](./data-sync.md): per-user sync with labels and `coalesce: 'active'` reuse of an in-flight run. Journey `data-sync`.
- [Manage run history](./run-history.md): cancel, retrigger, delete, view details, refresh, pagination. Journey `run-history`.
- [HTTP API](./http-api.md): `/api/durably/*` endpoints driven with `curl`. No scripted journey.
