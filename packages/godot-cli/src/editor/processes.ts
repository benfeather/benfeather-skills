import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import {
  atomicJson,
  readJson,
  ToolError,
  type Workspace,
  alive,
  processIdentity,
} from '@benfeather-skills/engine-runtime'

import { present } from '../core/narrow.ts'
import type { Context } from '../core/operations.ts'
import { entryPointPath } from '../entry-point.ts'

/** The processes godot-cli manages in a checkout: the editor's launcher and its private display. */
export type ProcessName = 'editor' | 'editor-display'

export interface ManagedProcess {
  readonly name: string
  readonly pid: number
  readonly identity: string
  readonly command: readonly string[]
  readonly log: string
  readonly state: string
}

export function managedProcesses(ws: Workspace): ManagedProcess[] {
  const directory = join(ws.state, 'processes')
  return existsSync(directory)
    ? readdirSync(directory)
        .filter((p) => p.endsWith('.json') && !p.endsWith('.request.json'))
        .map((path) => readJson<ManagedProcess>(join(directory, path)))
    : []
}

export function startProcess(
  ctx: Context,
  name: ProcessName,
  command: readonly string[],
  env = ctx.env,
): ManagedProcess {
  const old = managedProcesses(ctx.ws).find((p) => p.name === name)
  if (old && alive(old.pid, old.identity))
    throw new ToolError('PROCESS_ALREADY_RUNNING', `${name} is already running.`, old)
  const directory = join(ctx.ws.state, 'processes')
  mkdirSync(directory, { recursive: true })
  const request = join(directory, `${name}.request.json`)
  const log = join(directory, `${name}-${Date.now()}.log`)
  atomicJson(request, {
    name,
    command,
    cwd: ctx.ws.root,
    log,
    record: join(directory, `${name}.json`),
  })
  const child = spawn(process.execPath, [entryPointPath('workers/process'), request], {
    cwd: ctx.ws.root,
    env,
    detached: true,
    stdio: 'ignore',
  })
  // Its own executable, which exists, so the spawn has a pid at once.
  const pid = present(child.pid, `${name}'s process id`)
  child.unref()
  const record: ManagedProcess = {
    name,
    pid,
    identity: processIdentity(pid),
    command,
    log,
    state: 'running',
  }
  atomicJson(join(directory, `${name}.json`), record)
  return record
}

export async function stopProcess(ctx: Context, name: string): Promise<unknown> {
  const record = managedProcesses(ctx.ws).find((p) => p.name === name)
  if (!record || !alive(record.pid, record.identity)) return { stopped: false, name }
  process.kill(record.pid, 'SIGTERM')
  // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
  for (let i = 0; i < 40 && alive(record.pid, record.identity); i++) await Bun.sleep(100)
  if (alive(record.pid, record.identity))
    throw new ToolError(
      'PROCESS_STOP_PENDING',
      `${name} has not stopped; inspect its log before retrying.`,
      record,
      { retryable: true },
    )
  return { stopped: true, name, log: record.log }
}
