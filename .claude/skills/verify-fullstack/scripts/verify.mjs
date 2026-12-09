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

function runPaths(runId) {
  if (!runId) fail('run id is required')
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

function isAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function listeningPid(port) {
  const r = spawnSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'])
  return r.stdout.toString().trim().split('\n').filter(Boolean).map(Number)
}

function git(...gitArgs) {
  return spawnSync('git', gitArgs, { cwd: ROOT }).stdout.toString().trim()
}

async function probe(url) {
  const page = await fetch(url).catch((e) => ({ ok: false, error: e }))
  const pageOk = page.ok && (await page.text()).includes(APP_TITLE)
  const api = await fetch(`${url}/api/durably/runs?limit=1`).catch(() => null)
  const apiBody = api?.ok ? await api.json().catch(() => null) : null
  return { pageOk, apiOk: Array.isArray(apiBody) }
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
    writeFileSync(
      join(paths.evidence, 'build.log'),
      build.stdout.toString() + build.stderr.toString(),
    )
    if (build.status !== 0)
      fail('build failed', { log: join(paths.evidence, 'build.log') })
  }
  if (!existsSync(join(APP_DIR, 'build/server/index.js'))) {
    fail('examples/fullstack/build is missing; launch without --skip-build')
  }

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
    port,
    url,
    db,
    gitRev: git('rev-parse', 'HEAD'),
    gitDirty: git('status', '--porcelain').length > 0,
    startedAt: new Date().toISOString(),
    evidence: paths.evidence,
  }
  writeFileSync(paths.state, JSON.stringify(state, null, 2))

  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    if (!isAlive(child.pid)) fail('server exited during startup', { log })
    const { pageOk, apiOk } = await probe(url)
    if (pageOk && apiOk) return out({ ok: true, ...state, log })
    await new Promise((r) => setTimeout(r, 250))
  }
  fail('server did not become ready within 30s', { log, ...state })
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
  if (isAlive(state.pid)) {
    process.kill(state.pid, 'SIGTERM')
    const deadline = Date.now() + 5000
    while (isAlive(state.pid) && Date.now() < deadline)
      spawnSync('sleep', ['0.1'])
    if (isAlive(state.pid)) process.kill(state.pid, 'SIGKILL')
  }
  rmSync(paths.instance, { recursive: true, force: true })
  out({ ok: true, stopped: state.pid, evidenceKept: paths.evidence })
}

// ---------- drive ----------

function loadPlaywright() {
  const req = createRequire(join(ROOT, 'packages/durably/package.json'))
  return req('playwright')
}

function journeyRecorder(evidenceDir, name) {
  const dir = join(evidenceDir, name)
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
  return { dir, record, capture }
}

function expect(condition, message, data) {
  if (!condition)
    throw new Error(`${message}${data ? ` :: ${JSON.stringify(data)}` : ''}`)
}

function readRunFromDb(db, runId) {
  const conn = new DatabaseSync(db, { readOnly: true })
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

// Run IDs are ULIDs: runs created within ~256 ms share the 8-char prefix the table shows.
// Narrow rows with every distinguishing text (job name, unique label, status), never the short ID alone.
function historyRow(page, ...texts) {
  let rows = page.getByRole('row')
  for (const t of texts) rows = rows.filter({ hasText: t })
  return rows
}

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
  )
  expect(res.ok, `GET /runs failed (${res.status})`)
  return res.json()
}

async function fullIdFromDetails(row) {
  const page = row.page()
  await row.getByRole('button', { name: 'View' }).click()
  await page.getByRole('heading', { name: 'Run Details' }).waitFor()
  const value = page
    .getByText('ID:', { exact: true })
    .locator('xpath=following-sibling::span')
  return (await value.textContent()).trim()
}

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
    await rec.capture(page, '01-initial')

    await page.getByRole('button', { name: 'Image Processing' }).click()
    await page.getByLabel('Filename').fill(filename)
    await page.getByLabel('Width').fill('1024')
    rec.record('submit', { filename, width: 1024 })
    await submit(page, 'Process Image')
    const shortId = await triggeredShortId(page)
    rec.record('triggered', { shortId })
    await rec.capture(page, '02-triggered')

    await page.getByText('Completed!').waitFor({ timeout: 20_000 })
    const outputText = await page
      .getByText('Completed!')
      .locator('xpath=..')
      .locator('pre')
      .textContent()
    const output = JSON.parse(outputText)
    const expectedUrl = `https://cdn.example.com/1024/${filename}`
    expect(output.url === expectedUrl, 'output url mismatch', output)
    await page.getByRole('heading', { name: 'Logs' }).waitFor()
    await page.getByText(`Uploaded to: ${expectedUrl}`).waitFor()
    rec.record('completed', { output })
    await rec.capture(page, '03-completed')

    const [mine] = (
      await listRuns(state.url, { jobName: 'process-image' })
    ).filter((r) => r.input?.filename === filename)
    expect(
      mine?.id.startsWith(shortId),
      'run for this filename not found via API',
      mine,
    )
    const fullId = mine.id
    const row = historyRow(
      page,
      `${shortId}...`,
      'process-image',
      'source=server',
    )
    await row
      .getByText('completed', { exact: true })
      .waitFor({ timeout: 10_000 })
    expect(
      (await fullIdFromDetails(row.first())).startsWith(shortId),
      'details ID mismatch',
    )
    rec.record('details', { fullId })
    await rec.capture(page, '04-details')
    await page.getByRole('button', { name: 'Close run details' }).click()

    await page.reload()
    await historyRow(page, `${shortId}...`, 'process-image')
      .first()
      .getByText('completed', { exact: true })
      .waitFor()
    await rec.capture(page, '05-after-reload')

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

    await page.getByText('Completed!').waitFor({ timeout: 20_000 })
    const output = JSON.parse(
      await page
        .getByText('Completed!')
        .locator('xpath=..')
        .locator('pre')
        .textContent(),
    )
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

    const row = historyRow(page, `userId=${userId}`)
    await row
      .getByText('completed', { exact: true })
      .waitFor({ timeout: 10_000 })
    const fullId = await fullIdFromDetails(row)
    await page.getByRole('button', { name: 'Close run details' }).click()

    const runs = await listRuns(state.url, {
      jobName: 'data-sync',
      'label.userId': userId,
    })
    const db = readRunFromDb(state.db, fullId)
    rec.record('second-view', { firstId, secondId, runs, db })
    expect(
      runs.length === 1 && runs[0].id === fullId,
      'resubmit must reuse the active run',
      runs,
    )
    expect(db.run?.status === 'completed', 'DB run not completed', db)
    return { runId: fullId, output, coalesced: true }
  },

  // Feature: run-history.md
  async 'run-history'({ page, state, rec, tag }) {
    const userId = `verify-cancel-${tag}`
    await page.goto(state.url)
    await page.getByRole('button', { name: 'Data Sync' }).click()
    await page.getByLabel('User ID').fill(userId)
    await submit(page, 'Start Sync')
    const shortId = await triggeredShortId(page)
    const label = `userId=${userId}`
    await historyRow(page, label)
      .getByRole('button', { name: 'Cancel' })
      .click({ timeout: 5_000 })
    const cancelledRow = historyRow(page, label, 'cancelled')
    await cancelledRow.waitFor({ timeout: 10_000 })
    rec.record('cancelled', { shortId })
    await rec.capture(page, '01-cancelled')
    const fullId = await fullIdFromDetails(cancelledRow)
    await page.getByRole('button', { name: 'Close run details' }).click()

    await cancelledRow.getByRole('button', { name: 'Retrigger' }).click()
    let newId = null
    const deadline = Date.now() + 10_000
    while (!newId && Date.now() < deadline) {
      const runs = await listRuns(state.url, {
        jobName: 'data-sync',
        'label.userId': userId,
      })
      newId = runs.find((r) => r.id !== fullId)?.id ?? null
      if (!newId) await page.waitForTimeout(200)
    }
    expect(newId, 'retrigger did not create a new run')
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
    rec.record('deleted', { fullId, api, db })
    await rec.capture(page, '03-deleted')
    return { cancelled: fullId, retriggered: newId }
  },
}

async function drive() {
  const [runId, name] = args
  const journey = journeys[name]
  if (!journey)
    fail(`unknown journey "${name}"`, { journeys: Object.keys(journeys) })
  const { state } = readState(runId)
  const rec = journeyRecorder(state.evidence, name)
  const { chromium } = loadPlaywright()
  const browser = await chromium.launch({
    headless: !args.includes('--headed'),
  })
  const page = await browser.newPage({
    viewport: { width: 1400, height: 1000 },
  })
  const consoleErrors = []
  page.on(
    'console',
    (m) => m.type() === 'error' && consoleErrors.push(m.text()),
  )
  page.on('pageerror', (e) => consoleErrors.push(String(e)))
  try {
    const tag = `${state.runId}-${Date.now().toString(36)}`
    rec.record('start', { tag })
    const result = await journey({ page, state, rec, tag })
    rec.record('result', { result, consoleErrors })
    out({ ok: true, journey: name, result, consoleErrors, evidence: rec.dir })
  } catch (error) {
    await rec.capture(page, 'zz-failure').catch(() => {})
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
    await browser.close()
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
await commands[command]()
