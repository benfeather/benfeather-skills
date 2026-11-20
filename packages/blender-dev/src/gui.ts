// GUI Blender, as the MCP add-on needs it: started by a detached supervisor that takes a slot of
// the repository's pool, then runs Blender in a systemd scope whose MemoryHigh is the GUI's limit
// and MemoryMax a quarter above it, and gives the slot back when Blender quits. Blender opens on a
// private Xvfb display (gui-display.ts), or with --desktop on the desktop's own. It takes no GPU
// lease: it would hold it for hours.
//
// `gui` returns once the add-on answers on the port, reusing a session already answering there,
// and records what it starts so `gui stop` closes only those.

import { spawn, type SpawnOptions } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import {
  alive,
  atomicJson,
  memoryLimit,
  processIdentity,
  readJson,
  scopeSupport,
  ToolError,
  type MemoryLimit,
  type Workspace,
} from 'dev-runtime'

import { findBlender } from './blender.ts'
import { runLog, type Session } from './execute.ts'
import { requireXvfb } from './gui-display.ts'
import { disown, lockPort, own, ownedOn, sameStart, type OwnedGui } from './gui-owned.ts'
import { probe, type BlenderSession } from './mcp.ts'

/** GUI Blender's resident limit, in GB, when BLENDER_DEV_GUI_MEMORY_GB doesn't set one. */
const defaultGuiMemoryGB = 12

/** How long `gui` waits for the add-on to answer, slot wait included, without --timeout. */
export const defaultGuiTimeoutS = 120

/** GUI Blender's limit: BLENDER_DEV_GUI_MEMORY_GB, else defaultGuiMemoryGB; 0 is none. */
export function guiMemory(
  env: Readonly<Record<string, string | undefined>>,
): MemoryLimit | undefined {
  const value = env['BLENDER_DEV_GUI_MEMORY_GB']
  const gb = value === undefined || value === '' ? defaultGuiMemoryGB : Number(value)
  if (!Number.isFinite(gb) || gb < 0)
    throw new ToolError('INVALID_ARGUMENT', 'BLENDER_DEV_GUI_MEMORY_GB must be a number of GB.')
  return memoryLimit(gb, 1, { setting: 'BLENDER_DEV_GUI_MEMORY_GB', owner: 'blender-dev-gui' })
}

/** What the GUI supervisor is asked to start, and where it answers. */
export interface GuiRequest {
  readonly cwd: string
  readonly blender: string
  readonly file?: string
  readonly port: number
  /** Open on the desktop's display, not a private Xvfb one. */
  readonly desktop?: boolean
  /** Gui_start.py's answer: the add-on listening, or why not. */
  readonly status: string
  /** The supervisor's answer once it holds a slot and Blender starts. */
  readonly marker: string
  readonly log: string
}

/**
 * What `gui` asks for: a port, a file to open in a Blender it starts, whether that Blender opens on
 * the desktop's display rather than a private one, and how long to wait.
 */
export interface GuiOptions {
  readonly port: number
  readonly file?: string
  readonly desktop?: boolean
  readonly timeoutS: number
}

/** A GUI Blender answering on its port, as `gui` reports it. */
export interface Ready {
  readonly state: 'ready'
  readonly port: number
  readonly pid: number
  readonly reused: boolean
  readonly owned: boolean
  readonly file: string
  readonly objects: number
  readonly version: string
  readonly note?: string
}

/** The session answering on `port` as Ready. */
function ready(
  session: Readonly<BlenderSession>,
  port: number,
  {
    reused,
    owned,
    note,
  }: { readonly reused: boolean; readonly owned: boolean; readonly note?: string },
): Ready {
  return {
    state: 'ready',
    port,
    pid: session.pid,
    reused,
    owned,
    file: session.file,
    objects: session.objects,
    version: session.version,
    ...(note === undefined ? {} : { note }),
  }
}

/** NO_DISPLAY unless the environment names a Wayland or X display for Blender's window. */
function requireDisplay(env: Readonly<Record<string, string | undefined>>): void {
  if ((env['WAYLAND_DISPLAY'] ?? '') !== '' || (env['DISPLAY'] ?? '') !== '') return
  throw new ToolError(
    'NO_DISPLAY',
    'No display: neither WAYLAND_DISPLAY nor DISPLAY is set, so GUI Blender has nowhere to open. Set them from the desktop session (`systemctl --user show-environment` lists them), or render headless with `blender-dev run --gpu script.py`.',
  )
}

/** The last lines of `log`, or a note that it is empty. */
function tail(log: string): string {
  const text = existsSync(log) ? readFileSync(log, 'utf8').trim() : ''
  return text === '' ? '(the log is empty)' : text.split('\n').slice(-15).join('\n')
}

/** The supervisor `startSupervisor` started: its pid, and its systemd scope where it has one. */
interface Supervisor {
  readonly pid: number
  readonly unit: string | null
}

/**
 * Starts the supervisor on `request` in its own session and, where systemd runs, its own scope, so
 * it and Blender outlive the call (and the cgroup) that started them, and stopping the scope stops
 * it and its Xvfb. Its own errors go to `log`, Blender's log, so a supervisor that fails leaves its
 * reason there.
 */
function startSupervisor(ws: Workspace, path: string, log: string, env: Session['env']): Supervisor {
  const worker = [resolve(import.meta.dirname, 'gui-worker.ts'), path]
  mkdirSync(dirname(log), { recursive: true })
  const out = openSync(log, 'a', 0o600)
  const options: SpawnOptions = {
    cwd: ws.root,
    env: { ...env },
    detached: true,
    stdio: ['ignore', out, out],
  }
  const unit =
    scopeSupport(env) === 'systemd'
      ? `blender-dev-gui-supervisor-${process.pid}-${Date.now()}.scope`
      : null
  const argv =
    unit === null
      ? [process.execPath, ...worker]
      : [
          'systemd-run',
          '--user',
          '--scope',
          '--quiet',
          '--collect',
          `--unit=${unit}`,
          '--',
          process.execPath,
          ...worker,
        ]
  const child = spawn(argv[0] ?? process.execPath, argv.slice(1), options)
  closeSync(out)
  child.unref()
  if (child.pid === undefined)
    throw new ToolError('GUI_NOT_STARTED', 'The GUI supervisor could not be started.')
  return { pid: child.pid, unit }
}

/** What gui_start.py wrote, once it has. */
interface Status {
  readonly state: 'listening' | 'failed'
  readonly pid: number
  readonly error?: string
  readonly message?: string
}

/** What `request`'s gui_start.py wrote, or null before it has. */
const statusOf = (request: Readonly<GuiRequest>) =>
  existsSync(request.status) ? readJson<Status>(request.status) : null

/**
 * Why `record`'s Blender isn't ready by its deadline: the phase it is stuck in. `closed` says this
 * call closes it; a call that joined another's start leaves it to that call.
 */
function timeoutError(
  record: Readonly<OwnedGui>,
  request: Readonly<GuiRequest>,
  s: number,
  closed: boolean,
) {
  const fate = closed
    ? 'so it was closed'
    : `and the blender-dev gui call that started it closes it at its own deadline (\`blender-dev gui stop --port ${record.port}\` closes it now)`
  if (!existsSync(request.marker))
    return new ToolError(
      'GUI_TIMEOUT',
      `GUI Blender waited ${s} s for a slot of the repository's pool, ${fate}: blender-dev doctor shows who holds them. Pass --timeout SECONDS to wait longer.`,
    )
  if (statusOf(request) === null)
    return new ToolError(
      'GUI_TIMEOUT',
      `GUI Blender started but hadn't opened its window and run its startup script after ${s} s, ${fate}. ${request.desktop === true ? 'A locked desktop whose monitors sleep gives a new window no output: drop --desktop to open on a private display, or unlock the screen and start again.' : 'Pass --timeout SECONDS to wait longer, or render headless (blender-dev run --gpu script.py).'} Its log ends:\n${tail(record.log)}`,
    )
  return new ToolError(
    'ADDON_NOT_CONNECTING',
    `The MCP add-on said it listens on port ${record.port} but didn't answer there within ${s} s, ${fate}. Its log ends:\n${tail(record.log)}`,
  )
}

/** `record` with Blender's pid, from its status file, recorded. */
function withBlender(env: Session['env'], record: Readonly<OwnedGui>, pid: number): OwnedGui {
  const known = { ...record, pid, identity: processIdentity(pid) }
  own(env, known)
  return known
}

/**
 * Ready once gui_start.py says the add-on listens and it answers as that Blender; else null. A
 * startup that failed records Blender's pid, so the stop that follows can close it.
 */
async function answered(
  env: Session['env'],
  record: Readonly<OwnedGui>,
  request: Readonly<GuiRequest>,
  reused: boolean,
): Promise<Ready | null> {
  const status = statusOf(request)
  if (status?.state === 'failed') {
    // Only the call that started it stops it, so only that one records it.
    if (!reused && Number.isInteger(status.pid)) withBlender(env, record, status.pid)
    throw new ToolError(status.error ?? 'ADDON_NOT_LISTENING', status.message ?? '')
  }
  if (status?.state !== 'listening') return null
  const answer = await probe(record.port)
  if (answer.kind !== 'session' || answer.session.pid !== status.pid) return null
  withBlender(env, record, status.pid)
  return ready(answer.session, record.port, { reused, owned: true })
}

/**
 * Waits until the add-on of the Blender `record` names answers, recording Blender's pid. `started`
 * says this call started it, rather than joining another call's start.
 */
async function awaitReady(
  env: Session['env'],
  start: Readonly<Start>,
  timeoutS: number,
): Promise<Ready> {
  const { record, request, started } = start
  const deadline = Date.now() + timeoutS * 1000
  for (;;) {
    const done = await answered(env, record, request, !started)
    if (done !== null) return done
    if (!alive(record.supervisor, record.supervisorIdentity))
      throw new ToolError(
        'GUI_EXITED',
        `GUI Blender exited before its MCP add-on answered on port ${record.port}. Its log (${record.log}) ends:\n${tail(record.log)}`,
      )
    if (Date.now() > deadline) throw timeoutError(record, request, timeoutS, started)
    await Bun.sleep(200)
  }
}

/**
 * Whether `owned` is the Blender `found` answers as, recording its pid when its start hadn't yet:
 * a session another call started, reused before that call saw it answer.
 */
function ownedSession(
  env: Session['env'],
  found: Readonly<BlenderSession>,
  owned: Readonly<OwnedGui> | null,
): boolean {
  if (owned === null) return false
  if (owned.pid !== null) return owned.pid === found.pid
  const status = statusOf(readJson<GuiRequest>(owned.request))
  if (status?.state !== 'listening' || status.pid !== found.pid) return false
  withBlender(env, owned, found.pid)
  return true
}

/** The session answering on the port, reused as it is: FILE is never opened over its work. */
function reuse(
  session: Readonly<Session>,
  found: Readonly<BlenderSession>,
  options: Readonly<GuiOptions>,
  owned: Readonly<OwnedGui> | null,
): Ready {
  const file = options.file === undefined ? undefined : resolve(session.cwd, options.file)
  const open = found.file === '' ? 'an unsaved scene' : found.file
  return ready(found, options.port, {
    reused: true,
    owned: ownedSession(session.env, found, owned),
    ...(file === undefined || file === found.file
      ? {}
      : {
          note: `The session on port ${options.port} has ${open} open; ${file} was not opened, so its work is untouched. Open it through the add-on, or pass --port for a Blender of its own.`,
        }),
  })
}

/** A GUI Blender starting on a port: its record and request, and whether this call started it. */
interface Start {
  readonly record: OwnedGui
  readonly request: GuiRequest
  readonly started: boolean
}

/**
 * GUI Blender answering on `options.port`: the session already there, reused as it is, or one
 * started on `options.file` (or none) that this records as blender-dev's. A call that finds another
 * call's start in flight there waits on it. Fails with what stopped it: no Blender, no display, the
 * add-on missing or not answering, Blender exiting, or the wait.
 */
export async function launchGui(
  session: Readonly<Session>,
  ws: Workspace,
  options: Readonly<GuiOptions>,
): Promise<Ready> {
  const unlock = await lockPort(
    session.env,
    options.port,
    performance.now() + options.timeoutS * 1000,
  )
  let start: Ready | Start
  try {
    start = await claim(session, ws, options)
  } finally {
    unlock()
  }
  if (!('record' in start)) return start
  return start.started
    ? readyOrStop(session.env, start, options.timeoutS)
    : awaitReady(session.env, start, options.timeoutS)
}

/**
 * Under the port's lock: the session answering there as Ready, the start in flight there, or a
 * start of this call's own, recorded before the lock is let go.
 */
async function claim(
  session: Readonly<Session>,
  ws: Workspace,
  options: Readonly<GuiOptions>,
): Promise<Ready | Start> {
  const { port } = options
  const owned = ownedOn(session.env, port)
  const answer = await probe(port)
  if (answer.kind === 'session') return reuse(session, answer.session, options, owned)
  if (answer.kind === 'other')
    throw new ToolError(
      'PORT_BUSY',
      `Port ${port} answers, but not as a Blender MCP session (${answer.reason}): another program, or a busy Blender, too slow to answer or answering with an error. Pass --port with a free port.`,
    )
  if (owned !== null && owned.pid !== null)
    throw new ToolError(
      'ADDON_NOT_CONNECTING',
      `The GUI Blender blender-dev started on port ${port} (pid ${owned.pid}) no longer answers there. \`blender-dev gui stop --port ${port}\` closes it; then start again.`,
    )
  if (owned !== null)
    return { record: owned, request: readJson<GuiRequest>(owned.request), started: false }
  return startOn(session, ws, options)
}

/** Starts GUI Blender's supervisor on `options`, and records it. */
function startOn(
  session: Readonly<Session>,
  ws: Workspace,
  options: Readonly<GuiOptions>,
): Start {
  const { port } = options
  const blender = findBlender(session.env)
  // Xvfb is Linux's: elsewhere Blender opens on the desktop.
  const desktop = options.desktop === true || process.platform !== 'linux'
  if (desktop) requireDisplay(session.env)
  else requireXvfb(session.env)
  guiMemory(session.env)
  const dir = join(ws.state, 'gui')
  mkdirSync(dir, { recursive: true })
  const id = crypto.randomUUID()
  const request: GuiRequest = {
    cwd: session.cwd,
    blender: blender.path,
    ...(options.file === undefined ? {} : { file: resolve(session.cwd, options.file) }),
    port,
    ...(desktop ? { desktop: true } : {}),
    status: join(dir, `${id}.status.json`),
    marker: join(dir, `${id}.started.json`),
    log: runLog(ws, 'gui'),
  }
  const path = join(dir, `${id}.request.json`)
  atomicJson(path, request)
  const supervisor = startSupervisor(ws, path, request.log, session.env)
  const record: OwnedGui = {
    version: 1,
    port,
    supervisor: supervisor.pid,
    supervisorIdentity: processIdentity(supervisor.pid),
    pid: null,
    identity: null,
    unit: supervisor.unit,
    checkout: ws.root,
    file: request.file ?? null,
    request: path,
    log: request.log,
    startedAt: new Date().toISOString(),
  }
  own(session.env, record)
  return { record, request, started: true }
}

/** Waits for the Blender this call started to answer, closing it when it doesn't. */
async function readyOrStop(env: Session['env'], start: Readonly<Start>, timeoutS: number) {
  try {
    return await awaitReady(env, start, timeoutS)
  } catch (error) {
    // Its record as it stands, Blender's pid included once known, unless another start's.
    const current = ownedOn(env, start.record.port)
    await stopOwned(env, current !== null && sameStart(current, start.record) ? current : start.record)
    throw error
  }
}

/** The systemd scope Blender runs in, from its supervisor's marker, once it has started. */
function blenderUnit(record: Readonly<OwnedGui>): string | null {
  const { marker } = readJson<GuiRequest>(record.request)
  if (!existsSync(marker)) return null
  const { command } = readJson<{ command?: readonly string[] }>(marker)
  const flag = command?.find((arg) => arg.startsWith('--unit='))
  return flag === undefined ? null : `${flag.slice('--unit='.length)}.scope`
}

/**
 * Stops the systemd scopes of `record`'s supervisor and Blender, which it named: whatever the
 * signals left, such as a Blender whose pid was never recorded or an Xvfb whose supervisor was
 * killed. Scopes that are gone are skipped.
 */
function stopScopes(env: Session['env'], record: Readonly<OwnedGui>): void {
  const units = [record.unit, existsSync(record.request) ? blenderUnit(record) : null].filter(
    (unit) => unit !== null,
  )
  if (units.length === 0 || scopeSupport(env) !== 'systemd') return
  Bun.spawnSync(['systemctl', '--user', 'stop', '--quiet', ...units], {
    env: { ...env },
    stdout: 'ignore',
    stderr: 'ignore',
  })
}

/**
 * Stops the GUI Blender `record` names, and forgets it: SIGTERM to its supervisor, which stops
 * Blender with it (or gives up its slot wait), then SIGKILL to what still runs ten seconds on, then
 * the scopes they ran in.
 */
async function stopOwned(env: Session['env'], record: Readonly<OwnedGui>): Promise<void> {
  const blender = () =>
    record.pid !== null && record.identity !== null && alive(record.pid, record.identity)
  const supervisor = () => alive(record.supervisor, record.supervisorIdentity)
  const signal = (pid: number, name: NodeJS.Signals) => {
    try {
      process.kill(pid, name)
    } catch {
      // Gone already.
    }
  }
  if (supervisor()) signal(record.supervisor, 'SIGTERM')
  else if (blender() && record.pid !== null) signal(record.pid, 'SIGTERM')
  for (let i = 0; i < 100 && (supervisor() || blender()); i++) await Bun.sleep(100)
  if (blender() && record.pid !== null) signal(record.pid, 'SIGKILL')
  if (supervisor()) signal(record.supervisor, 'SIGKILL')
  stopScopes(env, record)
  await disown(env, record)
}

/** Closes the GUI Blender blender-dev started on `port`; never one it didn't start. */
export async function stopGui(session: Readonly<Session>, port: number): Promise<unknown> {
  const record = ownedOn(session.env, port)
  if (record === null)
    return {
      stopped: false,
      port,
      note: `No GUI Blender blender-dev started runs on port ${port}, so nothing was closed: a session it didn't start is never closed.`,
    }
  await stopOwned(session.env, record)
  return { stopped: true, port, pid: record.pid ?? record.supervisor }
}
