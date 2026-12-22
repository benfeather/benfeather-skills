// A started process admitted as drawn engines, held until it exits rather than for the call: the
// editor's.

import {
  admit,
  admittedCommand,
  type AdmittedCommand,
  type CommandOptions,
  type StartedProcess,
} from '@benfeather-skills/engine-runtime'

import { engineCaller } from '../core/engine-admission.ts'
import { engineClaims } from '../core/engine-limits.ts'
import type { Context } from '../core/operations.ts'
import { startProcess, type ManagedProcess, type ProcessName } from './processes.ts'

/** A process started under the admission, and the environment it was started in. */
export type StartedEngine = Readonly<{ process: ManagedProcess; env: AdmittedCommand['env'] }>

/** What is admitted: `copies` drawn engines for `operation`, also the process's name. */
export type StartedRun = Readonly<{
  operation: ProcessName
  copies: number
  /** `gpu` for one that draws on the GPU, holding a slot of its lease too. */
  render?: ManagedProcess['render']
  env: Readonly<Record<string, string | undefined>>
  command: Omit<CommandOptions, 'env'>
}>

/**
 * Runs `launch` admitted as `run`'s drawn engines, each claiming its whole engine.memoryGB, held by
 * the process `launch` starts through the given start until it exits, which later launches wait
 * for. The start runs a command under the admission's memory scope, as `run.command` asks.
 * @param ctx - The operation's context.
 * @param run - The run.
 * @param launch - The launch.
 * @returns The t.
 */
export function admitStarted<T extends StartedProcess>(
  ctx: Context,
  run: StartedRun,
  launch: (start: (command: readonly string[]) => StartedEngine) => Promise<T>,
): Promise<T> {
  const { operation, env, render } = run
  const admission = {
    operation,
    render,
    engines: engineClaims(ctx.ws, run.copies, { claim: 'drawn' }),
    holder: 'started',
    inside: engineCaller({ ...ctx, env }),
  } as const
  return admit(ctx.ws, admission, (held) =>
    launch((command) => {
      const admitted = admittedCommand(held, command, { ...run.command, env })
      return {
        process: startProcess(ctx, operation, admitted.command, { env: admitted.env, render }),
        env: admitted.env,
      }
    }),
  )
}
