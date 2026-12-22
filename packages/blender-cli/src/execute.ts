// A command's run in this process, as the shared result shape: Blender runs and checks here, the
// rest in their own modules. The CLI prints it; a job worker records it.

import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

import {
  asToolError,
  ToolError,
  type Result,
  type Workspace,
} from '@benfeather-skills/engine-runtime'

import type { Command } from './args.ts'
import { check } from './checks.ts'
import { requireFiles } from './checks/arguments.ts'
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

/**
 * A file `run` names, from the caller's folder; INVALID_ARGUMENT where there is none, which Blender
 * would take seconds to start and say.
 * @param cwd - The caller's folder.
 * @param file - The file as the command named it.
 * @returns The file's path.
 */
function namedFile(cwd: string, file: string): string {
  const path = resolve(cwd, file)
  if (!existsSync(path)) throw new ToolError('INVALID_ARGUMENT', `No such file: ${path}`)
  return path
}

/**
 * The run a `run` or check command makes, its timeout `timeoutS` when given.
 * @param command - The run or check command.
 * @param cwd - The caller's folder, which a relative script resolves from.
 * @param timeoutS - How long the run may take, when the caller set it.
 * @returns The run's request.
 */
export function runRequest(
  command: Extract<Command, { kind: 'run' | 'check' }>,
  cwd: string,
  timeoutS?: number,
): RunRequest {
  if (command.kind === 'run')
    return {
      operation: 'run',
      script: namedFile(cwd, command.script),
      args: command.args,
      gpu: command.gpu,
      timeoutMs: (timeoutS ?? runTimeoutS) * 1000,
      failure: 'BLENDER_FAILED',
      ...(command.blend === undefined ? {} : { blend: namedFile(cwd, command.blend) }),
    }
  const found = check(command.name)
  requireFiles(found.takes, command.values, cwd)
  return {
    operation: command.name,
    script: found.script,
    args: [JSON.stringify(command.values)],
    given: command.args,
    gpu: found.gpu,
    timeoutMs: (timeoutS ?? found.timeoutS) * 1000,
    failure: 'CHECK_FAILED',
  }
}

/**
 * A log for a run outside a job, in the checkout's state.
 * @param ws - The checkout whose state holds the log.
 * @param operation - The run's name, which names the log.
 * @returns The log's path.
 */
export function runLog(ws: Workspace, operation: string): string {
  const stamp = new Date().toISOString().replaceAll(/[:.]/gu, '-')
  return join(ws.state, 'logs', `${operation}-${stamp}-${process.pid}.log`)
}

/**
 * A failure as a result of `operation`: CANCELLED when its run was aborted.
 * @param operation - The run's name.
 * @param jobId - The run's job, if any.
 * @param caught - What the run threw.
 * @param aborted - Whether the run was cancelled.
 * @returns The failed result.
 */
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

/**
 * `action`'s data as a result of `operation`, or its failure as one.
 * @param operation - The run's name.
 * @param jobId - The run's job, if any.
 * @param action - The run itself.
 * @param signal - The signal that cancels the run.
 * @returns The result, ok or failed.
 */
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

/**
 * Runs a `run` or check command in `ws` here and now, logging to `log`.
 * @param session - The caller's environment and Blender.
 * @param ws - The checkout the run belongs to.
 * @param request - The run.
 * @param log - Where Blender's output goes.
 * @returns What the run printed and held.
 */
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
