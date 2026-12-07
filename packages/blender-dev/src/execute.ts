// A command's run in this process, as the shared result shape: Blender runs and checks here, the
// rest in their own modules. The CLI prints it; a job worker records it.

import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { asToolError, type Result, type Workspace } from '@benfeather-skills/engine-runtime'

import type { Command } from './args.ts'
import { pythonDir } from './blender.ts'
import { check } from './checks.ts'
import { runBlender, type RunReport, type RunRequest } from './runs.ts'

/** Where a command runs: the caller's folder, environment and OS, and what cancels it. */
export interface Session {
  readonly cwd: string
  readonly env: Readonly<Record<string, string | undefined>>
  readonly signal: AbortSignal
  /** The OS, which picks GUI Blender's display: this process's unless given. */
  readonly platform?: NodeJS.Platform
}

/** A Blender run's default timeout, in seconds: a long bake's. */
const runTimeoutS = 3600

/** A script `run` names: as given from the caller's folder, else one of blender-dev's own. */
function scriptPath(cwd: string, script: string): string {
  const given = resolve(cwd, script)
  const own = join(pythonDir, script)
  return existsSync(given) || !existsSync(own) ? given : own
}

/** The run a `run` or check command makes, its timeout `timeoutS` when given. */
export function runRequest(
  command: Extract<Command, { kind: 'run' | 'check' }>,
  cwd: string,
  timeoutS?: number,
): RunRequest {
  if (command.kind === 'run')
    return {
      operation: 'run',
      script: scriptPath(cwd, command.script),
      args: command.args,
      gpu: command.gpu,
      timeoutMs: (timeoutS ?? runTimeoutS) * 1000,
      failure: 'BLENDER_FAILED',
      ...(command.blend === undefined ? {} : { blend: resolve(cwd, command.blend) }),
    }
  const found = check(command.name)
  return {
    operation: command.name,
    script: found.script,
    args: command.args,
    gpu: found.gpu,
    timeoutMs: (timeoutS ?? found.timeoutS) * 1000,
    failure: 'CHECK_FAILED',
  }
}

/** A log for a run outside a job, in the checkout's state. */
export function runLog(ws: Workspace, operation: string): string {
  const stamp = new Date().toISOString().replaceAll(/[:.]/gu, '-')
  return join(ws.state, 'logs', `${operation}-${stamp}-${process.pid}.log`)
}

/** A failure as a result of `operation`: CANCELLED when its run was aborted. */
export function failureResult(
  operation: string,
  jobId: string | null,
  caught: unknown,
  aborted: boolean,
): Result {
  const error = asToolError(caught, aborted)
  return {
    version: 1,
    ok: false,
    operation,
    jobId,
    data: null,
    error: {
      code: error.code,
      message: error.message,
      details: error.details,
      retryable: error.retryable,
    },
  }
}

/** `action`'s data as a result of `operation`, or its failure as one. */
export async function asResult(
  operation: string,
  jobId: string | null,
  action: () => Promise<unknown>,
  signal: AbortSignal,
): Promise<Result> {
  try {
    return { version: 1, ok: true, operation, jobId, data: await action(), error: null }
  } catch (caught) {
    return failureResult(operation, jobId, caught, signal.aborted)
  }
}

/** Runs a `run` or check command in `ws` here and now, logging to `log`. */
export function blenderRun(
  session: Readonly<Session>,
  ws: Workspace,
  request: Readonly<RunRequest>,
  log: string,
): Promise<RunReport> {
  return runBlender(
    { ws, cwd: session.cwd, env: session.env, signal: session.signal, log },
    request,
  )
}
