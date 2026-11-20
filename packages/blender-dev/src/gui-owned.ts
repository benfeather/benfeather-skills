// The GUI Blenders blender-dev started, one record a port, machine-wide (ports are), so `gui stop`
// stops only those and a person's own Blender is never closed. A record names the supervisor from
// launch, and Blender's pid once its add-on listens, each with its start identity.

import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { alive, atomicJson, readJson } from 'dev-runtime'

/** A GUI Blender blender-dev started on `port`. */
export interface OwnedGui {
  readonly version: 1
  readonly port: number
  readonly supervisor: number
  readonly supervisorIdentity: string
  readonly pid: number | null
  readonly identity: string | null
  readonly checkout: string
  readonly file: string | null
  /** The supervisor's request, which names its marker, status file and log. */
  readonly request: string
  readonly log: string
  readonly startedAt: string
}

/** The folder of the records: $XDG_CACHE_HOME/blender-dev/gui, else ~/.cache's. */
function directory(env: Readonly<Record<string, string | undefined>>): string {
  const cache = env['XDG_CACHE_HOME'] ?? ''
  return join(cache === '' ? join(homedir(), '.cache') : cache, 'blender-dev', 'gui')
}

const recordPath = (env: Readonly<Record<string, string | undefined>>, port: number) =>
  join(directory(env), `port-${port}.json`)

/** Whether the GUI Blender `record` names still runs: Blender, or its supervisor before it. */
function running(record: Readonly<OwnedGui>): boolean {
  if (record.pid !== null && record.identity !== null) return alive(record.pid, record.identity)
  return alive(record.supervisor, record.supervisorIdentity)
}

/** The record of the GUI Blender blender-dev started on `port`, or null; drops a dead one's. */
export function ownedOn(
  env: Readonly<Record<string, string | undefined>>,
  port: number,
): OwnedGui | null {
  const path = recordPath(env, port)
  if (!existsSync(path)) return null
  const record = readJson<OwnedGui>(path)
  if (running(record)) return record
  rmSync(path, { force: true })
  return null
}

/** Every live GUI Blender blender-dev started, by port. */
export function ownedAll(env: Readonly<Record<string, string | undefined>>): OwnedGui[] {
  const dir = directory(env)
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .map((name) => /^port-(\d+)\.json$/u.exec(name)?.[1])
    .filter((port) => port !== undefined)
    .map((port) => ownedOn(env, Number(port)))
    .filter((record) => record !== null)
}

/** Records `record` as the GUI Blender blender-dev runs on its port. */
export function own(env: Readonly<Record<string, string | undefined>>, record: OwnedGui): void {
  mkdirSync(directory(env), { recursive: true })
  atomicJson(recordPath(env, record.port), record)
}

/** Forgets the GUI Blender on `port`. */
export function disown(env: Readonly<Record<string, string | undefined>>, port: number): void {
  rmSync(recordPath(env, port), { force: true })
}
