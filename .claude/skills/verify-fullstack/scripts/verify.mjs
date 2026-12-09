#!/usr/bin/env node
// Verification harness for examples/fullstack.
// Usage: see ../SKILL.md. Every subcommand prints JSON on stdout.

import { spawn, spawnSync } from 'node:child_process'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const APP_DIR = join(ROOT, 'examples/fullstack')
const RUNS_DIR = join(ROOT, '.verify/fullstack')
const APP_TITLE = 'Durably - Full-Stack React Router'

const [, , command, ...args] = process.argv

const out = (value) => console.log(JSON.stringify(value, null, 2))
const fail = (message, extra = {}) => {
  out({ ok: false, error: message, ...extra })
  process.exit(1)
}

const RUN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

function runPaths(runId) {
  if (!runId) fail('run id is required')
  // Keep every path under .verify/fullstack/: no separators, no "..".
  if (!RUN_ID_PATTERN.test(runId) || runId.includes('..'))
    fail(`invalid run id "${runId}": use letters, digits, ".", "_", "-"`)
  const dir = join(RUNS_DIR, runId)
  return {
    dir,
    instance: join(dir, 'instance'),
    evidence: join(dir, 'evidence'),
    state: join(dir, 'instance/state.json'),
  }
}

function readState(runId) {
  const paths = runPaths(runId)
  if (!existsSync(paths.state)) fail(`no live instance for run ${runId}`, paths)
  return { paths, state: JSON.parse(readFileSync(paths.state, 'utf8')) }
}

function freePort() {
  return new Promise((ok, ng) => {
    const server = createServer()
    server.once('error', ng)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => ok(port))
    })
  })
}

// Only ESRCH means "no such process". EPERM (another user, or a sandbox that blocks
// signals) means the PID exists but we may not signal it: treat it as alive.
function isAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code !== 'ESRCH'
  }
}

function runCmd(cmd, cmdArgs, options = {}) {
  const r = spawnSync(cmd, cmdArgs, options)
  if (r.error) throw new Error(`${cmd} failed: ${r.error.message}`)
  return r.stdout.toString().trim()
}

const listeningPid = (port) =>
  runCmd('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'])
    .split('\n')
    .filter(Boolean)
    .map(Number)

const git = (...gitArgs) => runCmd('git', gitArgs, { cwd: ROOT })

// Start time + command line identify a process; a reused PID has different values.
// Fixed locale and time zone, so launch and stop from different shells agree.
function processIdentity(pid) {
  const r = spawnSync('ps', ['-o', 'lstart=,command=', '-p', String(pid)], {
    env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' },
  })
  return r.status === 0 ? r.stdout.toString().trim() || null : null
}

const PROBE_TIMEOUT_MS = 5000

// Each request gets at most PROBE_TIMEOUT_MS and never runs past `deadline` (epoch ms).
async function probe(url, deadline = Infinity) {
  const get = (path) =>
    fetch(`${url}${path}`, {
      signal: AbortSignal.timeout(
        Math.max(1, Math.min(PROBE_TIMEOUT_MS, deadline - Date.now())),
      ),
    })
  const pageOk = await get('/')
    .then(async (r) => r.ok && (await r.text()).includes(APP_TITLE))
    .catch(() => false)
  const apiOk = await get('/api/durably/runs?limit=1')
    .then(async (r) => r.ok && Array.isArray(await r.json()))
    .catch(() => false)
  return { pageOk, apiOk }
}

async function launch() {
  const skipBuild = args.includes('--skip-build')
  const runId =
    args.find((a) => !a.startsWith('--')) ??
    `${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}-${process.pid}`
  const paths = runPaths(runId)
  if (existsSync(paths.state)) fail(`run ${runId} already has a live instance`)
  mkdirSync(paths.instance, { recursive: true })
  mkdirSync(paths.evidence, { recursive: true })

  if (!skipBuild) {
    // Builds @coji/durably, @coji/durably-react and the app (app imports the packages' dist).
    const build = spawnSync(
      'pnpm',
      ['exec', 'turbo', 'run', 'build', '--filter=example-fullstack...'],
      { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] },
    )
    // Append: a relaunch with the same run id must not erase the earlier build output.
    appendFileSync(
      join(paths.evidence, 'build.log'),
      `\n===== build ${new Date().toISOString()} =====\n` +
        build.stdout.toString() +
        build.stderr.toString(),
    )
    if (build.status !== 0)
      fail('build failed', { log: join(paths.evidence, 'build.log') })
  }
  if (!existsSync(join(APP_DIR, 'build/server/index.js'))) {
    fail('examples/fullstack/build is missing; launch without --skip-build')
  }

  const gitRev = git('rev-parse', 'HEAD')
  const gitDirty = git('status', '--porcelain').length > 0
  const port = await freePort()
  const url = `http://127.0.0.1:${port}`
  const db = join(paths.instance, 'durably.db')
  const servePkg = createRequire(join(APP_DIR, 'package.json')).resolve(
    '@react-router/serve/package.json',
  )
  const serveBin = join(
    dirname(servePkg),
    JSON.parse(readFileSync(servePkg, 'utf8')).bin['react-router-serve'],
  )
  const log = join(paths.evidence, 'server.log')
  appendFileSync(log, `\n===== launch ${new Date().toISOString()} =====\n`)
  const logFd = openSync(log, 'a')
  const child = spawn(process.execPath, [serveBin, './build/server/index.js'], {
    cwd: APP_DIR,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      NODE_ENV: 'production',
      DATABASE_URL: `file:${db}`,
    },
    detached: true,
    stdio: ['ignore', logFd, logFd],
  })
  child.unref()

  const state = {
    runId,
    pid: child.pid,
    identity: processIdentity(child.pid),
    port,
    url,
    db,
    gitRev,
    gitDirty,
    startedAt: new Date().toISOString(),
    evidence: paths.evidence,
  }
  // On any launch failure, kill the child we just spawned and drop its instance data.
  // child.kill() is a no-op once Node has reaped the child, so a reused PID is never hit.
  const abort = (message) => {
    if (child.exitCode === null && child.signalCode === null)
      child.kill('SIGKILL')
    rmSync(paths.instance, { recursive: true, force: true })
    fail(message, { log, ...state })
  }
  try {
    writeFileSync(paths.state, JSON.stringify(state, null, 2))
    if (!state.identity)
      abort('could not read the launched process identity (ps)')
    const deadline = Date.now() + 30_000
    while (Date.now() < deadline) {
      if (child.exitCode !== null || child.signalCode !== null)
        abort('server exited during startup')
      // Ready only when OUR process owns the port: another listener could have taken it.
      if (listeningPid(port).includes(child.pid)) {
        const { pageOk, apiOk } = await probe(url, deadline)
        if (pageOk && apiOk) return out({ ok: true, ...state, log })
      }
      await new Promise((r) => setTimeout(r, 250))
    }
  } catch (error) {
    abort(`launch failed: ${error.message}`)
  }
  abort('server did not become ready within 30s')
}

async function doctor() {
  const { state } = readState(args[0])
  const alive = isAlive(state.pid)
  const owners = listeningPid(state.port)
  const { pageOk, apiOk } = alive
    ? await probe(state.url)
    : { pageOk: false, apiOk: false }
  const head = git('rev-parse', 'HEAD')
  const checks = {
    processAlive: alive,
    sameProcessAsLaunch:
      alive &&
      !!state.identity &&
      processIdentity(state.pid) === state.identity,
    portOwnedByUs: owners.includes(state.pid),
    pageServesApp: pageOk,
    apiAnswers: apiOk,
    sameGitRevAsLaunch: head === state.gitRev,
    dbExists: existsSync(state.db),
  }
  const ok = Object.values(checks).every(Boolean)
  out({ ok, checks, ...state, currentGitRev: head, portOwners: owners })
  if (!ok) process.exit(1)
}

function stop() {
  const { paths, state } = readState(args[0])
  const identity = processIdentity(state.pid)
  if (identity === null && isAlive(state.pid)) {
    // ps failed (not "no such process"): we cannot tell whose PID this is, so keep everything.
    fail(
      'cannot read the identity of the recorded PID (ps failed); nothing killed, state kept. Run stop from a shell where ps works; if the launched server is confirmed gone, delete `instance` by hand',
      { instance: paths.instance, pid: state.pid, state: paths.state },
    )
  }
  if (identity !== null && identity !== state.identity) {
    // The PID is alive but is not the process we launched: touch nothing, keep the state.
    fail(
      'PID belongs to a different process than the one launched; nothing killed, state kept. If the launched server is gone (e.g. after a reboot), delete `instance` by hand',
      {
        instance: paths.instance,
        pid: state.pid,
        recordedIdentity: state.identity,
        currentIdentity: identity,
        state: paths.state,
      },
    )
  }
  const killed = identity !== null
  // SIGKILL: react-router-serve does not exit on SIGTERM while Durably's worker runs.
  if (killed) process.kill(state.pid, 'SIGKILL')
  rmSync(paths.instance, { recursive: true, force: true })
  out({
    ok: true,
    pid: state.pid,
    killed,
    ...(killed ? {} : { note: 'launched process had already exited' }),
    evidenceKept: paths.evidence,
  })
}

// ---------- drive ----------

function loadPlaywright() {
  const req = createRequire(join(ROOT, 'packages/durably/package.json'))
  return req('playwright')
}

// One directory per attempt, so a rerun never overwrites or mixes earlier evidence.
function journeyRecorder(evidenceDir, name, tag) {
  const dir = join(evidenceDir, name, tag)
  mkdirSync(dir, { recursive: true })
  const logFile = join(dir, 'journey.jsonl')
  const record = (step, data = {}) => {
    appendFileSync(
      logFile,
      JSON.stringify({ at: new Date().toISOString(), step, ...data }) + '\n',
    )
  }
  const capture = async (page, label) => {
    await page.screenshot({ path: join(dir, `${label}.png`), fullPage: true })
    writeFileSync(
      join(dir, `${label}.aria.txt`),
      await page.locator('body').ariaSnapshot(),
    )
    record('capture', { label })
  }
  const writeFile = (name, text) => writeFileSync(join(dir, name), text)
  return { dir, record, capture, writeFile }
}

function expect(condition, message, data) {
  if (!condition)
    throw new Error(`${message}${data ? ` :: ${JSON.stringify(data)}` : ''}`)
}

function readRunFromDb(db, runId) {
  // The server writes with a rollback journal; wait for its lock instead of failing at once.
  const conn = new DatabaseSync(db, { readOnly: true, timeout: 5000 })
  try {
    const run = conn
      .prepare(
        'select id, job_name, status, output, error from durably_runs where id = ?',
      )
      .get(runId)
    const labels = conn
      .prepare('select key, value from durably_run_labels where run_id = ?')
      .all(runId)
    const logs = conn
      .prepare(
        'select level, message from durably_logs where run_id = ? order by created_at',
      )
      .all(runId)
    return { run, labels, logs }
  } finally {
    conn.close()
  }
}

async function fetchRun(url, runId) {
  const res = await fetch(
    `${url}/api/durably/run?runId=${encodeURIComponent(runId)}`,
    { signal: AbortSignal.timeout(10_000) },
  )
  return {
    status: res.status,
    body: res.status === 200 ? await res.json() : await res.text(),
  }
}

async function triggeredShortId(page) {
  const line = page.getByText(/^Triggered:/)
  await line.waitFor({ timeout: 10_000 })
  return (await line.locator('span').textContent()).trim()
}

// Narrow table rows by every given text (unique label, job name; substring match).
function historyRow(page, ...texts) {
  let rows = page.getByRole('row')
  for (const t of texts) rows = rows.filter({ hasText: t })
  return rows
}

// Rows whose Status cell is exactly `status` (a label chip containing the word must not match).
const withStatus = (rows, status) =>
  rows.filter({
    has: rows.page().getByRole('cell', { name: status, exact: true }),
  })

// Submit a form and wait for the server action's response, so the next read is not stale.
async function submit(page, buttonName) {
  await Promise.all([
    page.waitForResponse(
      (r) =>
        r.request().method() === 'POST' &&
        new URL(r.url()).pathname.endsWith('.data'),
    ),
    page.getByRole('button', { name: buttonName }).click(),
  ])
  await page.getByRole('button', { name: buttonName }).waitFor()
}

async function listRuns(url, query) {
  const res = await fetch(
    `${url}/api/durably/runs?${new URLSearchParams(query)}`,
    { signal: AbortSignal.timeout(10_000) },
  )
  expect(res.ok, `GET /runs failed (${res.status})`)
  return res.json()
}

const detailValue = (page, label) =>
  page
    .getByText(label, { exact: true })
    .locator('xpath=following-sibling::span')
    .first()

// Run IDs are ULIDs, and the table shows only the first 8 chars, which are shared by
// runs created in the same ~1 s window. Open each candidate row's details until the
// modal shows exactly `fullId`; leave that modal open and return its status.
async function openDetails(page, fullId, ...texts) {
  const rows = historyRow(page, `${fullId.slice(0, 8)}...`, ...texts)
  await rows.first().waitFor({ timeout: 10_000 })
  const n = await rows.count()
  for (let i = 0; i < n; i++) {
    await rows.nth(i).getByRole('button', { name: 'View' }).click()
    await page.getByRole('heading', { name: 'Run Details' }).waitFor()
    if ((await detailValue(page, 'ID:').textContent()).trim() === fullId)
      return (await detailValue(page, 'Status:').textContent()).trim()
    await closeDetails(page)
  }
  throw new Error(`no Run History row opens details for ${fullId}`)
}

async function closeDetails(page) {
  await page.getByRole('button', { name: 'Close run details' }).click()
  await page
    .getByRole('heading', { name: 'Run Details' })
    .waitFor({ state: 'detached' })
}

// Poll the API until `predicate` holds for the run list (runs appear asynchronously).
async function waitForRuns(url, query, predicate, message) {
  const deadline = Date.now() + 10_000
  let runs = []
  while (Date.now() < deadline) {
    runs = await listRuns(url, query)
    if (predicate(runs)) return runs
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error(`${message} :: ${JSON.stringify(runs.map((r) => r.id))}`)
}

async function resultOutput(page) {
  await page.getByText('Completed!').waitFor({ timeout: 20_000 })
  return JSON.parse(
    await page
      .getByText('Completed!')
      .locator('xpath=..')
      .locator('pre')
      .textContent(),
  )
}

// The live progress panel (not the Run History table, which also has a Progress column).
const progressPanel = (page) =>
  page
    .locator('section')
    .filter({ has: page.getByText('Progress', { exact: true }) })
    .filter({ hasNot: page.getByRole('table') })

async function expectRowCount(rows, n) {
  const deadline = Date.now() + 10_000
  while ((await rows.count()) !== n && Date.now() < deadline)
    await rows.page().waitForTimeout(200)
  expect((await rows.count()) === n, `expected ${n} rows`, {
    actual: await rows.count(),
  })
}

const journeys = {
  // Feature: process-image.md
  async 'process-image'({ page, state, rec, tag }) {
    const filename = `verify-${tag}.jpg`
    await page.goto(state.url)
    await page.getByRole('heading', { name: APP_TITLE }).waitFor()
    await page.getByRole('button', { name: 'Image Processing' }).click()
    await rec.capture(page, '01-initial')

    await page.getByLabel('Filename').fill(filename)
    await page.getByLabel('Width').fill('1024')
    rec.record('submit', { filename, width: 1024 })
    await submit(page, 'Process Image')
    // SSE progress first: the live panel exists only while the run is leased (~1.5 s),
    // so read it before any API call or capture. One call, since it unmounts on completion.
    // The panel's ARIA snapshot is the proof: taken in the same call that finds it, so it
    // cannot miss the panel. The full-page screenshot after it is best-effort context.
    const panelAria = await progressPanel(page).ariaSnapshot({
      timeout: 10_000,
    })
    rec.writeFile('02-progress-panel.aria.txt', panelAria)
    const shown = panelAria.match(/\b([1-3])\/3\b/)?.[0]
    rec.record('progress', { shown, panelAria })
    expect(shown, 'progress panel did not show n/3', { panelAria })
    await rec.capture(page, '02-progress')

    const shortId = await triggeredShortId(page)
    const [mine] = await waitForRuns(
      state.url,
      { jobName: 'process-image' },
      (runs) => runs.some((r) => r.input?.filename === filename),
      'run for this filename not found via API',
    ).then((runs) => runs.filter((r) => r.input?.filename === filename))
    const fullId = mine.id
    expect(fullId.startsWith(shortId), 'Triggered: does not match the run', {
      shortId,
      fullId,
    })
    rec.record('triggered', { shortId, fullId })
    await rec.capture(page, '03-triggered')

    const output = await resultOutput(page)
    const expectedUrl = `https://cdn.example.com/1024/${filename}`
    expect(output.url === expectedUrl, 'output url mismatch', output)
    await page.getByRole('heading', { name: 'Logs' }).waitFor()
    await page.getByText(`Uploaded to: ${expectedUrl}`).waitFor()
    rec.record('completed', { output })
    await rec.capture(page, '04-completed')

    await withStatus(
      historyRow(page, `${shortId}...`, 'process-image'),
      'completed',
    )
      .first()
      .waitFor({ timeout: 10_000 })
    const status = await openDetails(
      page,
      fullId,
      'process-image',
      'source=server',
    )
    rec.record('details', { fullId, status })
    expect(status === 'completed', 'details status', { status })
    await rec.capture(page, '05-details')
    await closeDetails(page)

    await page.reload()
    const afterReload = await openDetails(page, fullId, 'process-image')
    expect(afterReload === 'completed', 'status after reload', { afterReload })
    await rec.capture(page, '06-after-reload')
    await closeDetails(page)

    const api = await fetchRun(state.url, fullId)
    expect(
      api.status === 200 && api.body.status === 'completed',
      'API run not completed',
      api,
    )
    expect(
      api.body.output?.url === expectedUrl,
      'API output mismatch',
      api.body,
    )
    const db = readRunFromDb(state.db, fullId)
    expect(
      db.run?.status === 'completed' && db.run.job_name === 'process-image',
      'DB run mismatch',
      db,
    )
    expect(
      db.labels.some((l) => l.key === 'source' && l.value === 'server'),
      'DB label missing',
      db,
    )
    rec.record('second-view', { api, db })
    return { runId: fullId, output }
  },

  // Feature: data-sync.md
  async 'data-sync'({ page, state, rec, tag }) {
    const userId = `verify-user-${tag}`
    const byUser = { jobName: 'data-sync', 'label.userId': userId }
    await page.goto(state.url)
    await page.getByRole('button', { name: 'Data Sync' }).click()
    await page.getByLabel('User ID').fill(userId)
    await submit(page, 'Start Sync')
    const firstId = await triggeredShortId(page)
    rec.record('triggered', { userId, shortId: firstId })

    // Second submit while the first run is still active must reuse it (coalesce: 'active').
    await submit(page, 'Start Sync')
    const secondId = await triggeredShortId(page)
    rec.record('resubmitted', { shortId: secondId })
    await rec.capture(page, '01-resubmitted')
    const runs = await listRuns(state.url, byUser)
    rec.record('runs-after-resubmit', { runs })
    expect(
      runs.length === 1 && firstId === secondId,
      'resubmit must reuse the active run (did the first run finish before the second submit?)',
      {
        firstId,
        secondId,
        runs: runs.map((r) => ({ id: r.id, status: r.status })),
      },
    )
    const fullId = runs[0].id
    expect(fullId.startsWith(firstId), 'Triggered: does not match the run', {
      firstId,
      fullId,
    })

    const output = await resultOutput(page)
    expect(
      output.synced + output.failed === 10,
      'synced + failed must be 10',
      output,
    )
    await page
      .getByText(
        `Sync complete: ${output.synced} synced, ${output.failed} failed`,
      )
      .waitFor()
    await rec.capture(page, '02-completed')

    await withStatus(historyRow(page, `userId=${userId}`), 'completed').waitFor(
      {
        timeout: 10_000,
      },
    )
    const status = await openDetails(page, fullId, `userId=${userId}`)
    rec.record('details', { fullId, status })
    expect(status === 'completed', 'details status', { status })
    await rec.capture(page, '03-details')
    await closeDetails(page)

    const api = await fetchRun(state.url, fullId)
    const db = readRunFromDb(state.db, fullId)
    rec.record('second-view', { api, db })
    expect(
      api.status === 200 &&
        api.body.output?.synced === output.synced &&
        api.body.labels?.userId === userId,
      'API run mismatch',
      api,
    )
    expect(db.run?.status === 'completed', 'DB run not completed', db)
    return { runId: fullId, output, coalesced: true }
  },

  // Feature: run-history.md
  async 'run-history'({ page, state, rec, tag }) {
    const userId = `verify-cancel-${tag}`
    const byUser = { jobName: 'data-sync', 'label.userId': userId }
    const label = `userId=${userId}`
    await page.goto(state.url)
    await page.getByRole('button', { name: 'Data Sync' }).click()
    await page.getByLabel('User ID').fill(userId)
    await submit(page, 'Start Sync')
    const shortId = await triggeredShortId(page)
    const [{ id: fullId }] = await waitForRuns(
      state.url,
      byUser,
      (runs) => runs.length === 1,
      'triggered run not found via API',
    )
    await historyRow(page, label)
      .getByRole('button', { name: 'Cancel' })
      .click({ timeout: 5_000 })
    const cancelledRow = withStatus(historyRow(page, label), 'cancelled')
    await cancelledRow.waitFor({ timeout: 10_000 })
    const status = await openDetails(page, fullId, label)
    rec.record('cancelled', { shortId, fullId, status })
    expect(status === 'cancelled', 'details status', { status })
    await rec.capture(page, '01-cancelled-details')
    await closeDetails(page)

    await cancelledRow.getByRole('button', { name: 'Retrigger' }).click()
    const runs = await waitForRuns(
      state.url,
      byUser,
      (rs) => rs.some((r) => r.id !== fullId),
      'retrigger did not create a new run',
    )
    const newId = runs.find((r) => r.id !== fullId).id
    await expectRowCount(historyRow(page, label), 2)
    rec.record('retriggered', { from: fullId, newId })
    await rec.capture(page, '02-retriggered')

    await cancelledRow.getByRole('button', { name: 'Delete' }).click()
    await cancelledRow.waitFor({ state: 'detached', timeout: 10_000 })
    await expectRowCount(historyRow(page, label), 1)
    const api = await fetchRun(state.url, fullId)
    const db = readRunFromDb(state.db, fullId)
    expect(api.status === 404, 'deleted run still served', api)
    expect(!db.run, 'deleted run still in DB', db)
    await page.reload()
    await expectRowCount(historyRow(page, label), 1)
    rec.record('deleted', { fullId, api, db })
    await rec.capture(page, '03-deleted-after-reload')
    return { cancelled: fullId, retriggered: newId }
  },
}

async function drive() {
  const [runId, name] = args
  const journey = journeys[name]
  if (!journey)
    fail(`unknown journey "${name}"`, { journeys: Object.keys(journeys) })
  const { state } = readState(runId)
  const tag = `${state.runId}-${Date.now().toString(36)}-${process.pid}`
  const rec = journeyRecorder(state.evidence, name, tag)
  rec.record('start', { tag })
  const consoleErrors = []
  let browser
  let page
  try {
    const { chromium } = loadPlaywright()
    browser = await chromium.launch({ headless: !args.includes('--headed') })
    page = await browser.newPage({ viewport: { width: 1400, height: 1000 } })
    page.on(
      'console',
      (m) => m.type() === 'error' && consoleErrors.push(m.text()),
    )
    page.on('pageerror', (e) => consoleErrors.push(String(e)))
    const result = await journey({ page, state, rec, tag })
    rec.record('result', { result, consoleErrors })
    out({ ok: true, journey: name, result, consoleErrors, evidence: rec.dir })
  } catch (error) {
    if (page) await rec.capture(page, 'zz-failure').catch(() => {})
    rec.record('failure', { error: String(error), consoleErrors })
    out({
      ok: false,
      journey: name,
      error: String(error),
      consoleErrors,
      evidence: rec.dir,
    })
    process.exitCode = 1
  } finally {
    await browser?.close().catch(() => {})
  }
}

const commands = { launch, doctor, drive, stop }
if (!commands[command]) {
  fail(
    'usage: verify.mjs launch [run-id] [--skip-build] | doctor <run-id> | drive <run-id> <journey> [--headed] | stop <run-id>',
    {
      journeys: Object.keys(journeys),
    },
  )
}
try {
  await commands[command]()
} catch (error) {
  fail(`${command} failed: ${error.message}`)
}
