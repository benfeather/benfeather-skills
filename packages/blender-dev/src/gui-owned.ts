// The GUI Blenders blender-dev started, one record a port, machine-wide (ports are), so `gui stop`
// stops only those and a person's own Blender is never closed. A record names the supervisor from
// launch, and Blender's pid once its add-on listens, each with its start identity. A port's lock
// makes the probe, the start and the record one step, so two `gui` calls never both start there.

import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { alive, atomicJson, mutex, readJson } from '@benfeather-skills/engine-runtime'

/** A GUI Blender blender-dev started on `port`. */
export interface OwnedGui {
  readonly version: 1
  readonly port: number
  readonly supervisor: number
  readonly supervisorIdentity: string
  readonly pid: number | null
  readonly identity: string | null
  /** The supervisor's systemd scope, which holds it and its Xvfb, where systemd runs. */
  readonly unit: string | null
  /** The `gui` call waiting on this start, which closes it at its deadline should it not answer. */
  readonly caller: number
  readonly callerIdentity: string
  readonly checkout: string
  readonly file: string | null
  /** The supervisor's request, which names its marker, status file and log. */
  readonly request: string
  readonly log: string
  readonly startedAt: string
}

/**
 * The folder of the records: $XDG_CACHE_HOME/blender-dev/gui, else ~/.cache's.
 * @param env - The environment that names $XDG_CACHE_HOME.
 * @returns The records' folder.
 */
function directory(env: Readonly<Record<string, string | undefined>>): string {
  const cache = env['XDG_CACHE_HOME'] ?? ''
  return join(cache === '' ? join(homedir(), '.cache') : cache, 'blender-dev', 'gui')
}

const recordPath = (env: Readonly<Record<string, string | undefined>>, port: number) =>
  join(directory(env), `port-${port}.json`)

/**
 * Whether the GUI Blender `record` names still runs: Blender, or its supervisor before it.
 * @param record - The GUI Blender's record.
 * @returns Whether Blender or its supervisor still runs.
 */
function running(record: Readonly<OwnedGui>): boolean {
  if (record.pid !== null && record.identity !== null) return alive(record.pid, record.identity)
  return alive(record.supervisor, record.supervisorIdentity)
}

/**
 * The record of the GUI Blender blender-dev started on `port`, or null; drops a dead one's.
 * @param env - The environment that places the records.
 * @param port - The add-on's port.
 * @returns The live record, or null.
 */
export function ownedOn(
  env: Readonly<Record<string, string | undefined>>,
  port: number,
): OwnedGui | null {
  const path = recordPath(env, port)
  if (!existsSync(path)) return null
  const record = readJson<OwnedGui>(path)
  if (running(record)) return record
  // Unlocked: a gui call may have just recorded a start of its own here, which stays.
  if (existsSync(path) && sameStart(readJson<OwnedGui>(path), record)) rmSync(path, { force: true })
  return null
}

/**
 * Every live GUI Blender blender-dev started, by port.
 * @param env - The environment that places the records.
 * @returns Each live record.
 */
export function ownedAll(env: Readonly<Record<string, string | undefined>>): OwnedGui[] {
  const dir = directory(env)
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .map((name) => /^port-(\d+)\.json$/u.exec(name)?.[1])
    .filter((port) => port !== undefined)
    .map((port) => ownedOn(env, Number(port)))
    .filter((record) => record !== null)
}

/**
 * Records `record` as the GUI Blender blender-dev runs on its port.
 * @param env - The environment that places the records.
 * @param record - The GUI Blender's record.
 */
export function own(env: Readonly<Record<string, string | undefined>>, record: OwnedGui): void {
  mkdirSync(directory(env), { recursive: true })
  atomicJson(recordPath(env, record.port), record)
}

/**
 * Holds `port`'s lock until the returned release, waiting until `deadline` (performance.now) for a
 * holder: another `gui` call between its probe and its record. RESOURCE_BUSY past it.
 * @param env - The environment that places the locks.
 * @param port - The port to lock.
 * @param deadline - When to stop waiting, on performance.now's clock.
 * @returns The lock's release.
 */
export function lockPort(
  env: Readonly<Record<string, string | undefined>>,
  port: number,
  deadline: number,
): Promise<() => void> {
  return mutex(join(directory(env), `port-${port}.lock`), 'blender-dev gui', undefined, deadline)
}

/**
 * Whether `a` and `b` record one start: the same supervisor process.
 * @param a - One record.
 * @param b - The other.
 * @returns Whether they are of one start.
 */
export const sameStart = (a: Readonly<OwnedGui>, b: Readonly<OwnedGui>): boolean =>
  a.supervisor === b.supervisor && a.supervisorIdentity === b.supervisorIdentity

/**
 * Forgets `record`'s GUI Blender, unless its port's record is already another start's.
 * @param env - The environment that places the records.
 * @param record - The record of the GUI Blender to forget.
 */
export async function disown(
  env: Readonly<Record<string, string | undefined>>,
  record: Readonly<OwnedGui>,
): Promise<void> {
  const path = recordPath(env, record.port)
  const unlock = await lockPort(env, record.port, Number.POSITIVE_INFINITY)
  try {
    if (existsSync(path) && sameStart(readJson<OwnedGui>(path), record)) rmSync(path)
  } finally {
    unlock()
  }
}
