// GUI Blender, as the MCP add-on needs it: started by a detached supervisor that waits its turn for
// a slot of the repository's pool and the GUI's claim of the engine memory, then runs Blender under
// no memory cap, whose kill would lose unsaved work; Blender holds both until it quits. On Linux
// Blender opens on a private Xvfb display (gui-display.ts); elsewhere on the login session's own. It
// takes no GPU lease: it would hold it for hours.
//
// `gui` returns once the add-on answers on the port, reusing a session already answering there,
// and records what it starts so `gui stop` closes only those.

import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

import {
  alive,
  atomicJson,
  changeOf,
  nextLook,
  processIdentity,
  readJson,
  ToolError,
  type Workspace,
} from '@benfeather-skills/engine-runtime'

import { findBlender } from './blender.ts'
import { runLog, type Session } from './execute.ts'
import { requireXvfb } from './gui-display.ts'
import { lockPort, own, ownedOn, sameStart, type OwnedGui } from './gui-owned.ts'
import { startSupervisor, stopOwned } from './gui-process.ts'
import type { GuiRequest } from './gui-request.ts'
import { probe, type BlenderSession } from './mcp.ts'

/** How long `gui` waits for the add-on to answer, slot wait included, without --timeout. */
export const defaultGuiTimeoutS = 120

/** What `gui` asks for: a port, a file to open in a Blender it starts, and how long to wait. */
export interface GuiOptions {
  readonly port: number
  readonly file?: string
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

/**
 * The session answering on `port` as Ready.
 * @param session - The session that answered.
 * @param port - Its port.
 * @param how - How the call came by it.
 * @param how.reused - Whether it was there before this call.
 * @param how.owned - Whether blender-cli started it.
 * @param how.note - What to tell the caller, if anything.
 * @returns The gui command's answer.
 */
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

/**
 * The last lines of `log`, or a note that it is empty.
 * @param log - The log's path.
 * @returns Its last lines, or the note.
 */
function tail(log: string): string {
  const text = existsSync(log) ? readFileSync(log, 'utf8').trim() : ''
  return text === '' ? '(the log is empty)' : text.split('\n').slice(-15).join('\n')
}

/** What gui_start.py wrote, once it has. */
interface Status {
  readonly state: 'listening' | 'failed'
  readonly pid: number
  readonly error?: string
  readonly message?: string
}

/**
 * What `request`'s gui_start.py wrote, or null before it has.
 * @param request - The GUI request.
 * @returns gui_start.py's status, or null.
 */
const statusOf = (request: Readonly<GuiRequest>) =>
  existsSync(request.status) ? readJson<Status>(request.status) : null

/**
 * Why `record`'s Blender isn't ready by its deadline: the phase it is stuck in. `closed` says this
 * call closes it; a call that joined another's start leaves it to that call.
 * @param record - The GUI Blender's record.
 * @param request - Its request, whose status names the phase.
 * @param s - The seconds the call waited.
 * @param closed - Whether this call closes the Blender.
 * @returns GUI_TIMEOUT, or the error of the phase it is stuck in.
 */
function timeoutError(
  record: Readonly<OwnedGui>,
  request: Readonly<GuiRequest>,
  s: number,
  closed: boolean,
) {
  const fate = closed
    ? 'so it was closed'
    : `and the blender-cli gui call that started it closes it at its own deadline, or the next gui call on port ${record.port} should that call be gone (\`blender-cli gui stop --port ${record.port}\` closes it now)`
  if (!existsSync(request.marker))
    return new ToolError(
      'GUI_TIMEOUT',
      `GUI Blender waited ${s} s for a slot of the repository's pool, ${fate}: blender-cli doctor shows who holds them. Pass --timeout SECONDS to wait longer.`,
    )
  if (statusOf(request) === null)
    return new ToolError(
      'GUI_TIMEOUT',
      `GUI Blender started but hadn't opened its window and run its startup script after ${s} s, ${fate}. Pass --timeout SECONDS to wait longer, or render headless (blender-cli run --gpu script.py). Its log ends:\n${tail(record.log)}`,
    )
  return new ToolError(
    'ADDON_NOT_CONNECTING',
    `The MCP add-on said it listens on port ${record.port} but didn't answer there within ${s} s, ${fate}. Its log ends:\n${tail(record.log)}`,
  )
}

/**
 * `record` with Blender's pid, from its status file, recorded.
 * @param env - The environment that places the records.
 * @param record - The GUI Blender's record.
 * @param pid - Blender's pid.
 * @returns The record as written.
 */
function withBlender(env: Session['env'], record: Readonly<OwnedGui>, pid: number): OwnedGui {
  const known = { ...record, pid, identity: processIdentity(pid) }
  own(env, known)
  return known
}

/**
 * Ready once gui_start.py says the add-on listens and it answers as that Blender; else null. A
 * startup that failed records Blender's pid, so the stop that follows can close it.
 * @param env - The environment that places the records.
 * @param record - The GUI Blender's record.
 * @param request - Its request.
 * @param reused - Whether this call reuses a start already there.
 * @returns The answer, or null while it isn't ready.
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

/** How seldom a start is looked at while its status file stands unchanged. */
const readyMs = 200

/**
 * Waits until the add-on of the Blender `record` names answers, recording Blender's pid. `started`
 * says this call started it, rather than joining another call's start.
 * @param env - The environment that places the records.
 * @param start - The start: its record, request and whether this call made it.
 * @param timing - How long to wait and until when.
 * @param timing.timeoutS - The seconds the call waits, for its error.
 * @param timing.deadline - When it stops waiting, on Date.now's clock.
 * @returns The answer once ready.
 */
async function awaitReady(
  env: Session['env'],
  start: Readonly<Start>,
  { timeoutS, deadline }: Readonly<Timing>,
): Promise<Ready> {
  const { record, request, started } = start
  using looks = nextLook({
    slowestMs: readyMs,
    watched: [changeOf(dirname(request.status), basename(request.status))],
  })
  for (;;) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
    const done = await answered(env, record, request, !started)
    if (done !== null) return done
    if (!alive(record.supervisor, record.supervisorIdentity))
      throw new ToolError(
        'GUI_EXITED',
        `GUI Blender exited before its MCP add-on answered on port ${record.port}. Its log (${record.log}) ends:\n${tail(record.log)}`,
      )
    if (Date.now() > deadline) throw timeoutError(record, request, timeoutS, started)
    // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
    await looks.again(deadline - Date.now())
  }
}

/**
 * Whether `owned` is the Blender `found` answers as, recording its pid when its start hadn't yet: a
 * session another call started, reused before that call saw it answer.
 * @param env - The environment that places the records.
 * @param found - The session answering on the port.
 * @param owned - blender-cli's record of the port, if any.
 * @returns Whether blender-cli started the session.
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

/**
 * The session answering on the port, reused as it is: FILE is never opened over its work.
 * @param session - The caller's environment.
 * @param found - The session answering on the port.
 * @param options - The gui call's options, whose FILE goes unopened.
 * @param owned - blender-cli's record of the port, if any.
 * @returns The answer.
 */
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

/** How long a `gui` call waits in all, and the Date.now it gives up at, its lock wait included. */
interface Timing {
  readonly timeoutS: number
  readonly deadline: number
}

/** A GUI Blender starting on a port: its record and request, and whether this call started it. */
interface Start {
  readonly record: OwnedGui
  readonly request: GuiRequest
  readonly started: boolean
}

/**
 * GUI Blender answering on `options.port`: the session already there, reused as it is, or one
 * started on `options.file` (or none) that this records as blender-cli's. A call that finds another
 * call's start in flight there waits on it. Fails with what stopped it: no Blender, no display, the
 * add-on missing or not answering, Blender exiting, or the wait.
 * @param session - The caller's folder, environment and Blender.
 * @param ws - The checkout the session runs in.
 * @param options - The port, the file and the wait.
 * @returns The answer once the session is ready.
 */
export async function launchGui(
  session: Readonly<Session>,
  ws: Workspace,
  options: Readonly<GuiOptions>,
): Promise<Ready> {
  const deadline = Date.now() + options.timeoutS * 1000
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
  const timing = { timeoutS: options.timeoutS, deadline }
  return start.started
    ? readyOrStop(session.env, start, timing)
    : awaitReady(session.env, start, timing)
}

/**
 * Under the port's lock: the session answering there as Ready, the start in flight there, or a
 * start of this call's own, recorded before the lock is let go.
 * @param session - The caller's folder, environment and Blender.
 * @param ws - The checkout the session runs in.
 * @param options - The port, the file and the wait.
 * @returns The answer, or the start to wait on.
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
      `The GUI Blender blender-cli started on port ${port} (pid ${owned.pid}) no longer answers there. \`blender-cli gui stop --port ${port}\` closes it; then start again.`,
    )
  if (owned === null) return startOn(session, ws, options)
  const request = readJson<GuiRequest>(owned.request)
  if (alive(owned.caller, owned.callerIdentity)) return { record: owned, request, started: false }
  // Its caller is gone (killed by its shell's timeout), so nothing would close a start that never
  // answers: this call takes it over, closing it at its own deadline.
  const record = { ...owned, ...thisCaller() }
  own(session.env, record)
  return { record, request, started: true }
}

/**
 * This process, as the `gui` call a start's record names to close it.
 * @returns The caller's pid and identity.
 */
const thisCaller = () => ({ caller: process.pid, callerIdentity: processIdentity(process.pid) })

/**
 * Starts GUI Blender's supervisor on `options`, and records it.
 * @param session - The caller's folder, environment and Blender.
 * @param ws - The checkout the session runs in.
 * @param options - The port, the file and the wait.
 * @returns The start this call made.
 */
function startOn(session: Readonly<Session>, ws: Workspace, options: Readonly<GuiOptions>): Start {
  const { port } = options
  const blender = findBlender(session.env)
  // Xvfb is Linux's: elsewhere Blender opens on the login session's own display.
  const nativeDisplay = (session.platform ?? process.platform) !== 'linux'
  if (!nativeDisplay) requireXvfb(session.env)
  const dir = join(ws.state, 'gui')
  mkdirSync(dir, { recursive: true })
  const id = crypto.randomUUID()
  const request: GuiRequest = {
    cwd: session.cwd,
    blender: blender.path,
    ...(options.file === undefined ? {} : { file: resolve(session.cwd, options.file) }),
    port,
    ...(nativeDisplay ? { nativeDisplay: true } : {}),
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
    ...thisCaller(),
    checkout: ws.root,
    file: request.file ?? null,
    request: path,
    log: request.log,
    startedAt: new Date().toISOString(),
  }
  own(session.env, record)
  return { record, request, started: true }
}

/**
 * Waits for the Blender this call started to answer, closing it when it doesn't.
 * @param env - The environment that places the records.
 * @param start - The start this call made.
 * @param timing - How long to wait and until when.
 * @returns The answer once ready.
 */
async function readyOrStop(env: Session['env'], start: Readonly<Start>, timing: Readonly<Timing>) {
  try {
    return await awaitReady(env, start, timing)
  } catch (error) {
    // Its record as it stands, Blender's pid included once known, unless another start's.
    const current = ownedOn(env, start.record.port)
    await stopOwned(
      env,
      current !== null && sameStart(current, start.record) ? current : start.record,
    )
    throw error
  }
}
