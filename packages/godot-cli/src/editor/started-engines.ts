// A started process admitted as drawn engines, held until it exits rather than for the call: the
// editor's and play's.

import {
  admit,
  admittedCommand,
  type AdmittedCommand,
  type CommandOptions,
  type StartedProcess,
} from 'dev-runtime'

import { engineCaller } from '../core/engine-admission.ts'
import { engineClaims } from '../core/engine-limits.ts'
import type { Context } from '../core/operations.ts'
import { startProcess, type ManagedProcess } from './processes.ts'

/** A process started under the admission, and the environment it was started in. */
export type StartedEngine = Readonly<{ process: ManagedProcess; env: AdmittedCommand['env'] }>

/** What is admitted: `copies` drawn engines for `operation`, also the process's name. */
export type StartedRun = Readonly<{
  operation: string
  copies: number
  queue: 'wait' | 'never'
  env: Readonly<Record<string, string | undefined>>
  command: Omit<CommandOptions, 'env'>
}>

/**
 * Runs `launch` admitted as `run`'s drawn engines, each claiming its whole engine.memoryGB, held by
 * the process `launch` starts through the given start until it exits, which later launches wait
 * for. The start runs a command under the admission's memory scope, as `run.command` asks.
 */
export function admitStarted<T extends StartedProcess>(
  ctx: Context,
  run: StartedRun,
  launch: (start: (command: readonly string[]) => StartedEngine) => Promise<T>,
): Promise<T> {
  const { operation, env } = run
  const admission = {
    operation,
    engines: engineClaims(ctx.ws, run.copies, { claim: 'drawn' }),
    readsImport: false,
    queue: run.queue,
    holder: 'started',
    inside: engineCaller({ ...ctx, env }),
  } as const
  return admit(ctx.ws, admission, (held) =>
    launch((command) => {
      const admitted = admittedCommand(held, command, { ...run.command, env })
      return {
        process: startProcess(ctx, operation, admitted.command, admitted.env),
        env: admitted.env,
      }
    }),
  )
}
