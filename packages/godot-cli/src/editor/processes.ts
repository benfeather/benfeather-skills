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

import type { Context } from '../core/operations.ts'
import { entryPointPath } from '../entry-point.ts'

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
  name: string,
  command: readonly string[],
  env = ctx.env,
): ManagedProcess {
  if (!/^[a-zA-Z0-9_-]+$/u.test(name))
    throw new ToolError(
      'INVALID_ARGUMENT',
      'Process name must contain only letters, digits, underscores and hyphens.',
    )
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
  const pid = child.pid ?? 0
  if (pid === 0) throw new ToolError('PROCESS_START_FAILED', `Could not start ${name}.`)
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
