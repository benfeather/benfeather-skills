// The GUI supervisor's process, from gui.ts's side: starting it detached in a scope of its own, and
// stopping it with the Blender and Xvfb it runs, by signal and then by their systemd scopes.

import { spawn, type SpawnOptions } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync } from 'node:fs'
import { dirname } from 'node:path'

import {
  alive,
  readJson,
  scopeSupport,
  ToolError,
  type Workspace,
} from '@benfeather-skills/engine-runtime'

import { entryPointPath } from './entry-point.ts'
import type { Session } from './execute.ts'
import { disown, ownedOn, type OwnedGui } from './gui-owned.ts'
import type { GuiRequest } from './gui-request.ts'

/** The supervisor `startSupervisor` started: its pid, and its systemd scope where it has one. */
export interface Supervisor {
  readonly pid: number
  readonly unit: string | null
}

/**
 * Starts the supervisor on `request` in its own session and, where systemd runs, its own scope, so
 * it and Blender outlive the call (and the cgroup) that started them, and stopping the scope stops
 * it and its Xvfb. Its own errors go to `log`, Blender's log, so a supervisor that fails leaves its
 * reason there.
 */
export function startSupervisor(
  ws: Workspace,
  path: string,
  log: string,
  env: Session['env'],
): Supervisor {
  const worker = [entryPointPath('gui-worker'), path]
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
export async function stopOwned(env: Session['env'], record: Readonly<OwnedGui>): Promise<void> {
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
