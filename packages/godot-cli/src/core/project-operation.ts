import { z } from 'zod'

import { withTurn } from './engine-admission.ts'
import { define, operations, type Definition, type Operation } from './operations.ts'

const gpuMode = z
  .enum(['none', 'gpu'])
  .default('none')
  .describe(
    "none: no GPU lease; gpu: take the machine's GPU lease before this operation's checkout lease and hold it throughout, so a GPU capture it starts (engine run --render gpu, scene shot, scene movie or scene trace --render gpu, a scenario that takes shots) inherits it. Default none.",
  )

const gpuModeNote =
  "With --mode gpu it first takes the machine's GPU lease, ahead of its checkout lease, and hands it down, so a GPU capture it starts draws rather than fail GPU_NOT_INHERITED; that wait can outlast a shell's foreground timeout, so start it with job start and follow it with job wait."

/** `operation` taking --mode gpu, under which its handler runs holding the GPU lease. */
function withGpuMode(operation: Operation): Operation {
  // safeExtend keeps the schema's strictness and any refinement of it.
  const schema = operation.schema.safeExtend({ mode: gpuMode })
  const split = (input: unknown) => {
    const { mode, ...rest } = schema.parse(input)
    return { mode: gpuMode.parse(mode), rest }
  }
  const { shortcut } = operation
  return {
    ...operation,
    description: `${operation.description} ${gpuModeNote}`,
    schema,
    leaseWaitMs: (input) => operation.leaseWaitMs(split(input).rest),
    inspectOnly: (input) => operation.inspectOnly(split(input).rest),
    ...(shortcut ? { shortcut: (ws, input) => shortcut(ws, split(input).rest) } : {}),
    handler: (ctx, input) => {
      const { mode, rest } = split(input)
      const render = mode === 'gpu' ? 'gpu' : undefined
      return withTurn(ctx, { operation: operation.name, render, timed: true }, (now) =>
        operation.handler(now, rest),
      )
    },
  }
}

/**
 * `define` as a project's extension imports it from 'godot-dev': its job-backed operation is
 * exclusive unless it says `exclusive: false`, so job start queues it for the checkout lease as it
 * does the built-in ones, and the engine runs it starts take the lease it holds.
 *
 * An exclusive one takes `--mode gpu` too, unless its schema has a mode of its own: the GPU
 * captures it starts would otherwise wait for the GPU holding the checkout lease it hands them, a
 * lock cycle they refuse (GPU_NOT_INHERITED). With it, the handler runs in a turn (withTurn) that
 * takes the whole GPU lease, setting the checkout lease down while it waits, and its children
 * inherit the GPU grant through its context's admission.
 *
 * @param options - The operation's definition, as `define` takes it
 */
export function defineProjectOperation<S extends z.ZodRawShape>(options: Definition<S>): void {
  const exclusive = options.exclusive ?? options.job === true
  define({ ...options, exclusive })
  const defined = operations.get(options.name)
  if (exclusive && defined !== undefined && !('mode' in defined.schema.shape))
    operations.set(options.name, withGpuMode(defined))
}
