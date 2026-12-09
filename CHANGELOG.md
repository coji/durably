# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.17.1] - 2026-12-09

### Changed

#### @coji/durably

- **better-sqlite3 13.2.0**: The Node.js SQLite driver dependency moves from 13.0.3 to 13.2.0, which bundles SQLite 3.54.1 (was 3.53.4) and loads a locally compiled binary before a prebuilt one (#342).

## [0.17.0] - 2026-11-09

### Fixed

#### @coji/durably

- **HTTP subscription data disclosure**: Global run subscriptions validate server-derived scopes before opening a stream. HTTP `run:coalesced` events no longer expose another trigger's discarded input or labels (#301).

### Changed

#### @coji/durably

- **Breaking: configured authorization hooks always run after successful authentication**, including when `authenticate` returns `undefined`. Throw a `Response` to reject unauthenticated requests; applications that allow anonymous requests must handle an undefined context in their hooks (#301).
- **Breaking: malformed run-list scopes are rejected with HTTP 400.** Return only supported `RunFilter` fields from `scopeRuns`: `jobName`, `labels`, `status`, `limit`, and `offset`. Use non-empty job names, string-valued labels, valid statuses, and non-negative safe integers for pagination (#301).
- **Breaking: authenticated global subscriptions require an explicit scope.** When `onRunAccess` is configured, provide `scopeRunsSubscribe`. Otherwise, `scopeRuns` may be used only when its result contains stream-compatible `jobName` and `labels` restrictions; defined `status`, `limit`, or `offset` restrictions are rejected. Handlers without `auth` retain their existing client-filtered behavior (#301).
- **Breaking: empty run filters match no runs.** `getRuns()` and HTTP run lists now return no runs for `jobName: []` or `status: []`; an empty allowed-job array on a global subscription receives no events. Omit a filter to leave it unrestricted (#301).
- **Breaking: HTTP coalesced events omit `skippedInput` and `skippedLabels`.** Trusted in-process `run:coalesced` listeners retain both fields (#301).

#### @coji/durably-react

- **Breaking: empty `useRuns` filters match no runs.** Both SPA and fullstack hooks treat `jobName: []` or `status: []` as an empty selection and avoid realtime subscriptions. Fullstack hooks also skip the list request. Omit the option for an unrestricted list (#301).
- **Breaking: `DurablyEvent` coalesced events no longer include `skippedInput` or `skippedLabels`**, matching the HTTP event projection (#301).
- The optional `@coji/durably` peer now requires `^0.17.0` to keep SPA and fullstack filtering behavior aligned.

## [0.16.1] - 2026-09-23

### Fixed

#### @coji/durably

- **Events follow their state writes directly**: `run:fail` and `run:cancel` are now emitted immediately after the status write, as `run:complete` already was. Before, code polling storage could see `failed` or `cancelled` a storage round trip before the event. `run:fail` now names the failed step from the failures recorded under the current lease instead of reading attempts back. The ordering is documented and tested on SQLite, PostgreSQL and the browser (#220).
- **Unregistered jobs**: a run whose job is not registered in the worker now emits `run:leased` and `run:fail` (with `failedStepName: 'unknown'`), like any other failed run. It is also cleaned up like one: with `preserveSteps: false` its checkpoints and logs are deleted (#220).
- **`cancel()` cleanup**: a failure to delete checkpoints after a committed cancellation is reported as `worker:error` (`context: 'cancel-cleanup'`) instead of rejecting `cancel()` (#220).
- **`onError` isolation**: an exception thrown by the `onError` handler, or a rejected promise from an async handler, is now ignored. Before, it escaped the emitting call (for example rejecting `cancel()` after a committed cancellation) and stopped delivery to the remaining listeners, and for an async listener it became an unhandled rejection (#220).
- **Stable run and log ordering**: `getRuns()` and `storage.getLogs()` break creation-time ties by ID, so runs or logs written in the same millisecond keep a deterministic order and `limit`/`offset` pages no longer overlap or skip (#219).

## [0.16.0] - 2026-09-21

### Added

#### @coji/durably

- **Durable step attempts**: Persist each callback attempt and optional JSON metadata across worker crashes, including unresolved attempts, and expose them through `getStepAttempts(runId)` (#193).
- **Parallel step joins**: `step.all({ branchName: callback })` runs named branches concurrently, replays completed branches after recovery, and keeps branch-specific attempt logs and checkpoint output when a sibling fails (#195).
- **Durable external waits**: Prepare and resolve persistent input addresses, suspend without occupying a worker slot or concurrency key, and resume the same run by checkpoint replay. Includes optional deadlines, input-wait and execution-slot timing, cancellation, idempotent signal receipts, direct wait queries, and waiting-aware active coalescing (#203, #204).
- **HTTP durable waits**: Inspect waits and deliver signals through run-authorized HTTP endpoints, with atomic accepted/duplicate receipts, explicit expired-wait responses, and reconnect-safe persisted reads. Includes outbound CI polling and local human-input examples (#205).

- **`coalesce: 'queue'` option**: Added `'queue'` to the `coalesce` trigger option (`trigger()`, `triggerAndWait()`, `batchTrigger()`, and HTTP `/trigger`). In this release, `'queue'` is behaviorally equivalent to `'skip'`: both create one trailing pending run behind an active leased run, and reuse an existing pending run with disposition `'coalesced'`. Further triggers while a trailing run is pending are coalesced without replacing its input (#198).
- **`coalesce: 'active'` option**: Reuse the oldest pending run or a same-job leased run with a valid lease for a concurrency key, otherwise create a pending run. Active selection is atomic across SQLite, libSQL, and PostgreSQL runtimes; coalesced events and HTTP responses expose the selected run status (#199).

#### @coji/durably-react

- **Waiting run tracking**: Hooks and HTTP run projections expose `isWaiting`, restore waiting runs on mount/reconnect, and preserve the pending/leased definition of `isActive` (#203).

- **Scoped `useJob` tracking**: SPA and fullstack hooks accept `scope.labels` and `triggerOptions`, expose `isResolving`, hydrate pending or leased selections immediately, and reject stale lookup results after triggers or scope changes. SPA `followLatest` now follows matching `run:trigger` events while runs are pending, as well as coalesced and leased events (#199).

### Changed

#### @coji/durably

- **Breaking: Node.js 22+ required** for the published core package. The bundled `better-sqlite3` driver moves to v13 (#189).
- **Kysely compatibility**: The peer dependency now supports 0.27, 0.28, and 0.29 (#189).

#### @coji/durably-react

- The optional `@coji/durably` peer now requires `^0.16.0` when using the core package; `docs/llms.md` is included in the npm package (#208).

### Fixed

#### @coji/durably

- SSE responses now set `Cache-Control: no-cache, no-transform` so compression middleware forwards events without leaving fullstack clients showing a completed run as pending (#189).

## [0.15.0] - 2026-03-29

### Breaking Changes

#### @coji/durably

- **`trigger()` return type changed to `TriggerResult`**: Returns `{ run, disposition }` where `disposition` is `'created' | 'idempotent' | 'coalesced'`. Add `coalesce: 'skip'` option to reuse an existing pending run instead of throwing. `concurrencyKey` now enforces max 1 pending run per key (#148)

#### @coji/durably-react

- **`useRunActions()` no longer returns `isLoading` / `error`**: Use React 19 `useTransition` for per-button pending UI and `try/catch` for error handling. Peer dependency raised to React 19+ (#179)

### Added

#### @coji/durably

- **`waitForRun(runId, options?)`**: Wait for an existing run to reach a terminal state, with `timeout`, `onProgress`, and `onLog` callbacks. Uses event-first resolution with storage polling fallback for cross-process observation (#151, #169)
- **`maxConcurrentRuns` option**: Enable parallel run processing in the worker. Defaults to `1` (sequential) (#173)
- **Event classification**: Events classified as Domain or Operational with `isDomainEvent()` type guard (#169)
- **Automatic WAL checkpoint**: Periodic `PRAGMA wal_checkpoint(TRUNCATE)` during idle maintenance for local SQLite backends, preventing unbounded WAL file growth. Probed at `migrate()` time; skipped for Turso, PostgreSQL, and browser environments (#181)

#### @coji/durably-react

- **`isTerminal` / `isActive` on run objects and hooks**: Derived status booleans replace manual status enumeration (#179)
- **`useRuns` status array filter**: `status` option accepts `RunStatus | RunStatus[]` to filter by multiple statuses (#154)
- **`createJobHooks().useRun()` lifecycle callbacks**: `onStart`, `onComplete`, and `onFail` options for per-run lifecycle handling (#155)
- **`createJobHooks()` options forwarding**: All hook options forwarded transparently via `Omit` (#179)

### Fixed

#### @coji/durably

- **`TypedRun` / `TypedClientRun` output type**: Default `output` type no longer includes `undefined`, removing unnecessary undefined checks (#145)

## [0.14.0] - 2026-03-16

### Added

#### @coji/durably

- **Export error classes**: `DurablyError`, `NotFoundError`, `ValidationError`, `ConflictError` now exported for programmatic error handling (#129)

### Fixed

#### @coji/durably

- **Prevent completed step from being written to cancelled run** (#128)
- **Return proper HTTP status codes and stop coercing input** (#129)
- **Separate maintenance from processOne to fix idle contract**: `processOne()` is now pure claim-execute-return. Lease normalization and auto-purge run only during idle cycles via worker `onIdle` callback (#134)
- **Catch rejected promises from async event listeners**: Async listener rejections are now forwarded to `onError` instead of being silently dropped. `withLogPersistence()` fixed to use explicit fire-and-forget (#137)

### Performance

#### @coji/durably

- **Skip write mutex for PostgreSQL backend**: PostgreSQL doesn't need the serialization mutex used for SQLite (#130)
- **Denormalize step_count and remove labels JSON fallback**: Avoids subqueries and JSON parsing in hot paths (#132)

### Internal

- Extract `claim-postgres.ts`, `claim-sqlite.ts`, `transformers.ts` from `storage.ts` for better separation of concerns (#133)
- Extract `toError()` helper in `errors.ts` to deduplicate error coercion pattern (#137)

### Documentation

- Document synchronous event listener behavior with best practices (#135)
- Add `run:lease-renewed` event to Events API reference
- Add error classes to Quick Reference and LLM documentation
- PostgreSQL example, database comparison guide, expanded LLM docs (#114-#120)

## [0.13.0] - 2026-03-16

### Breaking Changes

#### @coji/durably

- **Lease-based runtime model**: Complete rewrite of the execution engine. Runs are now claimed via leases with fencing tokens (`lease_generation`), enabling safe recovery from worker crashes. Expired leases are automatically reclaimed (#101)
- **`preserveSteps` replaces `cleanupSteps`**: Option renamed and default flipped for clarity. `preserveSteps: false` (default) deletes step data on terminal state — same behavior as before (#101)
- **Labels normalized into indexed table**: `durably_run_labels` replaces JSON-in-column storage for efficient label filtering. Migration is automatic (#103)
- **`retrigger()` validates input against current schema**: Throws if the original run's input doesn't match the current job's input schema (#104)

### Added

#### @coji/durably

- **`purgeRuns()` API**: Batch-delete terminal runs older than a cutoff date. Cascade-deletes associated steps, logs, and labels (#109)
  ```ts
  const deleted = await durably.purgeRuns({
    olderThan: new Date(Date.now() - 30 * 86400000),
    limit: 500,
  })
  ```
- **`retainRuns` option**: Auto-delete terminal runs during idle worker polling. Supports `'30d'`, `'24h'`, `'60m'` duration formats (#109)
  ```ts
  const durably = createDurably({
    dialect,
    retainRuns: '30d',
  })
  ```
- **PostgreSQL support**: Kysely PostgreSQL dialect now supported alongside SQLite/libSQL (#101)
- **Concurrency key enforcement via SQL**: `activeLeaseGuard` subquery in `claimNext` prevents duplicate leases for the same concurrency key without JS-side filtering (#101)

### Fixed

#### @coji/durably

- **SSE subscribe race condition**: Subscribe to events before reading DB state to prevent missed updates (#108)
- **SSE reconnection**: Only dispatch error on permanent CLOSED state, not transient disconnects (#108)

### Performance

#### @coji/durably

- **Remove `getRuns({ status: 'leased' })` from polling hot path**: `claimNext`'s SQL subquery already handles concurrency exclusion, eliminating a full table scan + JOIN + JSON parse per poll cycle (#109)

### Documentation

- Deployment guide with mode comparison (#104)
- `purgeRuns` and `retainRuns` in API reference, llms.md, and CLAUDE.md (#109)
- Runtime rearchitecture RFC (#97, #99)

## [0.12.0] - 2026-03-07

### Breaking Changes

#### @coji/durably

- **Rename `retry()` to `retrigger()`**: Creates a fresh run (new ID) with the same input instead of resetting the original run. Returns `Promise<Run>` instead of `Promise<void>` (#91)
  ```diff
  - await durably.retry(runId)
  + const newRun = await durably.retrigger(runId)
  ```
- **Remove `run:retry` event and `RunRetryEvent` type**: Since `retrigger()` creates a fresh run (not a mutation of the original), it emits `run:trigger` with the new run's ID. Consumers should listen for `run:trigger` and use `event.runId` to track the retriggered execution (#91)
- **`cleanupSteps` enabled by default**: Step output data is automatically deleted from `durably_steps` when runs reach terminal state (completed/failed/cancelled). Set `cleanupSteps: false` to preserve step data (#91)
- **HTTP endpoint rename**: `POST /retry` → `POST /retrigger`, returns `{ success: true, runId: string }` (#91)

#### @coji/durably-react

- **`useRunActions().retrigger()` returns new run ID**: `retrigger(runId)` now returns `Promise<string>` (the new run's ID) instead of `Promise<void>` (#91)

### Added

#### @coji/durably

- **`cleanupSteps` option**: Control automatic step data cleanup. Default `true`. Set to `false` if you need step data for debugging or auditing (#91)
- **`deleteSteps()` on Storage**: New internal method for step cleanup (#91)
- **`jobRegistry` check in `retrigger()`**: Throws `"Unknown job"` immediately if the job is no longer registered, instead of creating an orphaned run (#91)

### Internal

- Extract `getRunOrThrow()` helper in `durably.ts` to deduplicate run lookup pattern (#92)
- Extract `executeAction()` helper in `useRunActions.ts` to deduplicate fetch boilerplate (#92)

## [0.11.0] - 2026-03-07

### Breaking Changes

#### @coji/durably

- **Type-safe labels via `TLabels` generic**: `createDurably()` now accepts a `labels` Zod schema. `TLabels` is inferred and flows through `trigger()`, `getRuns()`, `Run`, and all auth hooks. Existing code without labels is unaffected (#75)
- **Auth middleware for `createDurablyHandler`**: New `auth` option with `authenticate`, `onTrigger`, `onRunAccess`, `scopeRuns`, and `scopeRunsSubscribe` hooks. `TContext` is inferred from `authenticate` return type (#76)

#### @coji/durably-react

- **Redesign: `createDurably` proxy pattern**: New recommended API replaces direct hook imports for fullstack mode. Import from `@coji/durably-react` (root) instead of `@coji/durably-react/client` (#82)
  ```ts
  import { createDurably } from '@coji/durably-react'
  import type { durably } from './durably.server'

  const durablyClient = createDurably<typeof durably>({ api: '/api/durably' })

  // Per-job hooks
  durablyClient.importCsv.useRun(runId)

  // Cross-job hooks
  durablyClient.useRuns({ pageSize: 10 })
  durablyClient.useRunActions()
  ```

### Added

#### @coji/durably

- **`onProgress` and `onLog` callbacks for `triggerAndWait()`**: Monitor job progress inline without subscribing to events (#71)
  ```ts
  const { output } = await job.triggerAndWait(input, {
    onProgress: (p) => console.log(`${p.current}/${p.total}`),
    onLog: (log) => console.log(log.message),
  })
  ```
- **`jobName` array filter in `getRuns()`**: Filter by multiple job names with `getRuns({ jobName: ['job-a', 'job-b'] })` (#73)
- **Multiple `jobName` filter in HTTP handler**: `GET /runs?jobName=a&jobName=b` (#74)

#### @coji/durably-react

- **`jobName` array filter in `useRuns()`**: Pass `jobName: string[]` to filter by multiple jobs in both fullstack and SPA modes (#74)
- **`DurablyClient` type**: Intersection of per-job `JobHooks` and cross-job utilities (`useRuns`, `useRunActions`) (#82)

### Fixed

#### @coji/durably-react

- **Stabilize `jobName` in browser `useRuns`**: Prevent unnecessary re-renders when `jobName` array reference changes (#74)

### Documentation

- Overhaul guide documentation for beginners: Quick Start, Server/Fullstack/SPA Mode tutorials, Error Handling, Auth, Multi-Tenant, and Deployment guides (#83)

## [0.10.0] - 2026-03-05

### Added

#### @coji/durably

- **SSE throttling for `step.progress()`**: Add `sseThrottleMs` option to `createDurablyHandler()` (default: 100ms) that throttles `run:progress` SSE events per run. First and last progress events are always delivered immediately. Non-progress events are never throttled. Set to `0` to disable
  ```ts
  const handler = createDurablyHandler(durably, {
    sseThrottleMs: 100, // default
  })
  ```
- **Export `CreateDurablyHandlerOptions` type** for typed handler configuration

## [0.9.0] - 2026-03-05

### Breaking Changes

#### @coji/durably

- **Rename `payload` to `input`**: Job run function parameter and `Run.payload` field renamed to `input` for clarity
  - `run: async (step, payload) => {}` → `run: async (step, input) => {}`
  - `Run.payload` → `Run.input`
- **Add `startedAt`/`completedAt` to Run type**: New timestamp fields on Run objects
- **Unify `ClientRun` type**: Server responses now strip internal fields, returning `ClientRun` consistently

### Added

#### @coji/durably

- **Kubernetes-style labels for run filtering**: Add labels to runs via `trigger()` and filter with `getRuns({ labels })`. Labels are validated and stored as JSON in SQLite
- **AbortSignal in `step.run()` for cooperative cancellation**: Step functions receive a signal for graceful abort handling
  ```ts
  await step.run('fetch-data', async (signal) => {
    const res = await fetch(url, { signal })
    return res.json()
  })
  ```
- **`step:cancel` event**: Cancelled steps emit `step:cancel` instead of `step:fail`, with `cancelled` step status in the database
- **`run:delete` event**: Fires when a run is deleted, enabling auto-refresh in React hooks
- **Label key validation**: Prevents json_extract injection issues

#### @coji/durably-react

- **`realtime` option for client-mode `useRuns`**: Control SSE subscription (default: `true`), matching browser-mode API
- **`run:delete` and `run:trigger` in `DurablyEvent` type**: Complete SSE event type coverage
- **`step:cancel` event handling**: Both browser and client mode hooks refresh on step cancellation

### Fixed

#### @coji/durably

- **Worker run claim TOCTOU race condition**: Atomic claim with `UPDATE ... WHERE status = 'pending'`
- **Preserve `started_at` on stale run re-claim**: No longer overwrites original start timestamp
- **Deterministic run ordering**: Use monotonic ULID for consistent trigger order
- **Include `jobName` and `labels` in `log:write` events**: Enables proper SSE filtering
- **Export `RunTriggerEvent` and `RunRetryEvent`**: Previously missing from package exports

#### @coji/durably-react

- **Initialize `isLoading` as `true` in `useRuns`**: Prevents flash of empty state
- **Add `step:fail` refresh in browser-mode `useRuns`**: Previously missing, causing stale UI
- **Add `labels` to `step:fail` and `step:cancel` in client-mode events**: Match server SSE payload
- **Add `stepName` and `labels` to `log:write` DurablyEvent type**: Match core event fields

### Changed

#### @coji/durably

- **Consolidate migrations v1-v3 into single v1**: Simpler for new installations
- **Optimize step boundary cancellation check**: In-memory signal instead of DB query

### Documentation

- Add SSR incompatibility warning for `createDurablyClient`
- Fix `step.progress()` `total` parameter documented as required (actually optional)
- Remove non-existent `isReady` from `useJob`/`useJobRun`/`useJobLogs` docs
- Add `step:cancel` to all example apps and guides
- Update all examples for `payload` → `input` rename

## [0.8.1] - 2026-01-18

### Added

#### @coji/durably-react

- **`isCancelled` state boolean for client-mode `useJob`**: Now consistent with browser-mode API
  - Previously missing from client-mode hook, causing inconsistency between modes

## [0.8.0] - 2026-01-11

### Added

#### @coji/durably-react

- **`autoResume` and `followLatest` options for client-mode `useJob`**: Match browser-mode API
  - `autoResume` (default: `true`): Auto-resume running/pending jobs on mount
  - `followLatest` (default: `true`): Switch to tracking new runs via SSE
  ```tsx
  const { trigger, status } = useJob({
    api: '/api/durably',
    jobName: 'my-job',
    autoResume: true,   // Auto-resume existing jobs
    followLatest: true, // Track new runs from other tabs
  })
  ```

## [0.7.0] - 2026-01-03

### Added

#### @coji/durably

- **Generic type parameter for `getRun<T>()` and `getRuns<T>()`**: Type-safe run retrieval
  ```ts
  // Untyped (returns Run)
  const run = await durably.getRun(runId)

  // Typed (returns custom type)
  type MyRun = Run & { payload: { userId: string }; output: { count: number } | null }
  const typedRun = await durably.getRun<MyRun>(runId)
  ```

#### @coji/durably-react

- **Generic type support for `useRuns` hook**: Multiple ways to get type-safe run access
  - `useRuns<TRun>(options)` - Pass type parameter for dashboards with multiple job types
  - `useRuns(jobDefinition, options?)` - Pass JobDefinition to infer types and auto-filter by jobName
  - `useRuns(options?)` - Untyped usage for simple cases
  - New `TypedRun<TInput, TOutput>` type for browser hooks
  - New `TypedClientRun<TInput, TOutput>` type for client hooks
  ```tsx
  // Dashboard with multiple job types
  type DashboardRun = TypedRun<ImportInput, ImportOutput> | TypedRun<SyncInput, SyncOutput>
  const { runs } = useRuns<DashboardRun>({ pageSize: 10 })

  // Single job with auto-filter
  const { runs } = useRuns(myJob)
  // runs[0].output is typed as the job's output type
  ```

## [0.6.1] - 2026-01-03

### Fixed

#### @coji/durably

- Run ordering now deterministic when multiple runs are created within the same millisecond
  - Added ULID-based secondary sort key to `getNextPendingRun()`

### Changed

#### @coji/durably

- Internal code organization improvements (no API changes)
  - Extracted SSE utilities to `sse.ts`
  - Extracted HTTP response helpers to `http.ts`
  - Centralized error handling in `errors.ts`

#### @coji/durably-react

- Internal code organization improvements (no API changes)
  - Extracted shared subscription logic to `shared/` directory
  - Created `useSubscription` hook for unified state management
  - Extracted `useAutoResume` and `useJobSubscription` hooks
  - Unified event subscriber patterns between browser and client modes

## [0.6.0] - 2026-01-02

### Breaking Changes

#### @coji/durably

- **`register()` API simplified**: `registerAll()` renamed to `register()`, old single-job signature removed
  ```diff
  - const job = durably.register(jobDef)
  + const { job } = durably.register({ job: jobDef })
  ```

#### @coji/durably-react

- **`DurablyProvider` simplified**: Removed `autoStart`, `onReady` props and `isReady` state
  - Provider now only provides context; durably instance must be initialized before passing
  - All hooks no longer return `isReady` - always ready when durably is available
  - Migration: Call `await durably.init()` before passing to `DurablyProvider`
  ```diff
  - <DurablyProvider durably={durably} autoStart onReady={() => console.log('ready')}>
  + <DurablyProvider durably={durably}>
  ```
- **React 19 required**: `peerDependencies` now requires React 19+ (uses `React.use()` hook)

### Added

#### @coji/durably

- **`init()` method**: Combines `migrate()` and `start()` for simpler initialization
  ```ts
  const durably = createDurably({ dialect })
  await durably.init() // migrate + start in one call
  ```
- **Type-safe `durably.jobs` property**: Access registered jobs with full type inference
  ```ts
  const durably = createDurably({ dialect }).register({ processImage, syncUsers })
  await durably.jobs.processImage.trigger({ imageId: '123' }) // Type-safe
  ```
- **Retry from cancelled state**: `retry()` now works on both `failed` and `cancelled` runs
- **New events**: `run:trigger`, `run:cancel`, `run:retry` for complete run lifecycle tracking
- **`completedStepCount` on `Run` type**: Number of completed steps, available in `getRun()`, `getRuns()`

#### @coji/durably/server

- **New endpoints**: `GET /steps?runId=xxx`, `DELETE /run?runId=xxx`
- **SSE enhancements**: `/runs/subscribe` now streams all lifecycle events
  - Run events: `run:trigger`, `run:start`, `run:complete`, `run:fail`, `run:cancel`, `run:retry`, `run:progress`
  - Step events: `step:start`, `step:complete`, `step:fail`
  - Log events: `log:write`

#### @coji/durably-react

- **`useRuns` hook**: List and paginate runs with filtering (`jobName`, `status`) and real-time updates
  - Subscribes to step and progress events for live dashboard updates
- **`useJob` options**: `autoResume` (track pending/running jobs on mount), `followLatest` (switch to latest run)
- **`createDurablyClient`**: Type-safe client factory for server-connected mode
- **`createJobHooks`**: Per-job hook factory for server-connected mode

#### @coji/durably-react/client

- **`useRunActions` enhancements**: `deleteRun()`, `getRun()`, `getSteps()`
- **Step progress**: `completedStepCount` and `currentStepIndex` on `ClientRun` and `RunRecord` types
- **New type exports**: `RunRecord`, `StepRecord`

### Changed

- Simplified README files - detailed documentation moved to website
- Updated all examples to use new `register()` API pattern
- Added Turbo for monorepo task orchestration
- Unified dashboard UI across all examples

### Fixed

- Type inference for `register()` return value now works correctly
- SSE stream lifecycle properly cleaned up on client disconnect

## [0.5.0] - 2025-12-24

### Added

#### @coji/durably

- `run:progress` event: Now emitted when `step.progress()` is called
  - Enables real-time progress tracking via event subscription
  - Event payload: `{ runId, jobName, progress: { current, total?, message? } }`
- `getJob(name)`: Retrieve a registered job by name
- `subscribe(runId)`: Subscribe to run events as a ReadableStream
- `createDurablyHandler(durably)`: Create HTTP handlers for client/server architecture

#### @coji/durably-react (New Package)

- Initial release of React bindings for Durably
- **Browser-complete mode**: Run Durably entirely in the browser with SQLite WASM
  - `DurablyProvider`: React context provider for Durably instance
  - `useDurably`: Access the Durably instance directly
  - `useJob`: Trigger and monitor a job with real-time updates
  - `useJobRun`: Subscribe to an existing run by ID
  - `useJobLogs`: Subscribe to logs from a run
- **Server-connected mode**: Connect to a remote Durably server via SSE
  - `useJob`, `useJobRun`, `useJobLogs` from `@coji/durably-react/client`
  - Works with `createDurablyHandler` on the server

## [0.4.0] - 2025-12-23

### Breaking Changes

- **New API pattern**: `defineJob()` + `durably.register()` replaces `durably.defineJob()`
  - `defineJob()` is now a standalone function that creates a `JobDefinition`
  - `durably.register({ name: jobDef })` registers jobs and returns an object of `JobHandle`s
  - This enables idempotent registration (safe for React StrictMode)
  - Supports registering multiple jobs in a single call

### Migration

```diff
- import { createDurably } from '@coji/durably'
+ import { createDurably, defineJob } from '@coji/durably'

- const myJob = durably.defineJob({
-   name: 'my-job',
-   input: z.object({ id: z.string() }),
- }, async (step, payload) => {
-   // ...
- })
+ const myJobDef = defineJob({
+   name: 'my-job',
+   input: z.object({ id: z.string() }),
+   run: async (step, payload) => {
+     // ...
+   },
+ })
+ const { myJob } = durably.register({ myJob: myJobDef })
```

### Removed

- Japanese documentation (consolidated to English only for easier maintenance)

## [0.3.0] - 2025-12-22

### Added

- Bundled LLM/AI agent documentation in npm package (`docs/llms.md`)
  - Enables coding agents to read documentation directly from `node_modules`
  - Inspired by [ryoppippi's approach](https://ryoppippi.com/blog/2025-12-14-publish-docs-on-npm-ja)

## [0.2.0] - 2025-12-22

### Breaking Changes

- Renamed job handler first argument from `context` to `step` (Inngest-style API)
  - `JobContext` → `StepContext`
  - `createJobContext` → `createStepContext`
  - Handler signature: `(context, payload)` → `(step, payload)`

### Migration

```diff
- durably.defineJob({ name: 'my-job', input }, async (context, payload) => {
-   await context.run('step1', () => doSomething())
+ durably.defineJob({ name: 'my-job', input }, async (step, payload) => {
+   await step.run('step1', () => doSomething())
  })
```

## [0.1.1] - 2025-12-21

### Added

- Initial public release
- Step-oriented resumable batch execution
- SQLite persistence (Node.js and browser)
- Event system for job monitoring
- Progress tracking
- Concurrency control
