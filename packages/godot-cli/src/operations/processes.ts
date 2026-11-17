import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'

import { z } from 'zod'

import { atomicJson, localPath, readJson, ToolError, type Workspace } from '../core/context.ts'
import { alive, processIdentity } from '../core/locks.ts'
import { define, type Context } from '../core/operations.ts'
import { waitForLog } from '../core/process.ts'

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
  const child = spawn(
    process.execPath,
    [resolve(import.meta.dirname, '../workers/process.ts'), request],
    { cwd: ctx.ws.root, env, detached: true, stdio: 'ignore' },
  )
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
      true,
    )
  return { stopped: true, name, log: record.log }
}

define({
  name: 'process start',
  description:
    'Start a command in the background as a named, owned process with its own log; the command follows --. Use process stop to end it and all it started.',
  schema: z
    .object({
      name: z.string().describe('A name for the process: letters, digits, _ and - only.'),
      forward: z
        .array(z.string())
        .min(1)
        .describe('The command and its arguments, given after --.'),
    })
    .strict(),
  positional: ['name'],
  exclusive: true,
  handler: (ctx, input) => startProcess(ctx, input.name, input.forward),
})
define({
  name: 'process stop',
  description: 'Stop a process that process start started, and everything it started.',
  schema: z
    .object({ name: z.string().describe('The name the process was started under.') })
    .strict(),
  positional: ['name'],
  handler: (ctx, input) => stopProcess(ctx, input.name),
})
define({
  name: 'process list',
  description:
    'List the background processes process start owns, whether each is alive, and their logs.',
  schema: z.object({}).strict(),
  handler: (ctx) =>
    managedProcesses(ctx.ws)
      .filter((p) => !p.name.endsWith('.request'))
      .map((p) => ({ ...p, alive: alive(p.pid, p.identity) })),
})
/** The log `wait` reads: an absolute path as given, anywhere; a relative one inside the checkout. */
function watchedPath(ctx: Context, file: string): string {
  return isAbsolute(file) ? file : localPath(ctx.ws, file)
}

/** Ends a wait once the given process does; without one the wait runs out its timeout. */
function endedWith(pid: number | undefined): { ended?: () => boolean } {
  return pid === undefined ? {} : { ended: () => !alive(pid) }
}

define({
  name: 'wait',
  description:
    "Wait for a line matching a pattern in a log, surviving truncation and replacement, and return it; fails at the timeout or once a given process ends. Use it instead of sleeping. It only reads, so an absolute path may lie outside the checkout, such as a host's background-task output file.",
  schema: z
    .object({
      file: z
        .string()
        .describe(
          'The log to watch: relative to the checkout, or an absolute path anywhere (it is only read).',
        ),
      pattern: z.string().describe('A JavaScript regular expression a line must match.'),
      timeout: z.coerce
        .number()
        .positive()
        .default(300)
        .describe('Seconds to wait before failing; default 300.'),
      after: z.coerce
        .number()
        .int()
        .nonnegative()
        .default(0)
        .describe('Ignore the first N lines; default 0 reads the log from its start.'),
      pid: z.coerce
        .number()
        .int()
        .positive()
        .optional()
        .describe('Fail as soon as this process ends; default waits out the timeout.'),
    })
    .strict(),
  positional: ['file', 'pattern'],
  handler: async (ctx, input) => ({
    // Read-only, so an absolute path outside the checkout is allowed; a relative one stays inside.
    line: await waitForLog(watchedPath(ctx, input.file), new RegExp(input.pattern, 'u'), {
      signal: ctx.signal,
      timeoutMs: input.timeout * 1000,
      after: input.after,
      ...endedWith(input.pid),
    }),
  }),
})
