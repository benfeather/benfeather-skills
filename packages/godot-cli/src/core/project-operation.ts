import { z } from 'zod'

import { withTurn } from './engine-admission.ts'
import { present } from './narrow.ts'
import { define, operationRegistry, type Definition, type Operation } from './operations.ts'

const gpuMode = z
  .enum(['none', 'gpu'])
  .default('none')
  .describe(
    "none: no GPU lease; gpu: take the machine's GPU lease before this operation's checkout lease and hold it throughout, so a GPU capture it starts (engine run --render gpu, scene shot, scene movie or scene trace --render gpu, a scenario that takes shots) inherits it. Default none.",
  )

const gpuTimed = z
  .boolean()
  .default(false)
  .describe(
    'With --mode gpu, take the whole GPU lease, for an operation that times frames (a timed scenario). Default false: it shares the card with other drawn runs.',
  )

const gpuModeNote =
  "With --mode gpu it first takes the machine's GPU lease, ahead of its checkout lease, and hands it down, so a GPU capture it starts draws rather than fail GPU_NOT_INHERITED; that wait can outlast a shell's foreground timeout, so start it with job start and follow it with job wait."

/**
 * `operation` taking --mode gpu, under which its handler runs holding the GPU lease, and --timed.
 * @param operation - The operation.
 * @returns The operation.
 */
function withGpuMode(operation: Operation): Operation {
  // safeExtend keeps the schema's strictness and any refinement of it.
  const schema = operation.schema.safeExtend({ mode: gpuMode, timed: gpuTimed })
  const split = (input: unknown) => {
    const { mode, timed, ...rest } = schema.parse(input)
    return { mode: gpuMode.parse(mode), timed: gpuTimed.parse(timed), rest }
  }
  return {
    ...operation,
    description: `${operation.description} ${gpuModeNote}`,
    schema,
    leaseWaitMs: (input) => operation.leaseWaitMs(split(input).rest),
    inspectOnly: (input) => operation.inspectOnly(split(input).rest),
    handler: (ctx, input) => {
      const { mode, timed, rest } = split(input)
      const render = mode === 'gpu' ? 'gpu' : undefined
      return withTurn(ctx, { operation: operation.name, render, timed }, (now) =>
        operation.handler(now, rest),
      )
    },
  }
}

/**
 * `define` as a project's extension imports it from 'godot-cli': its job-backed operation is
 * exclusive unless it says `exclusive: false`, so job start queues it for the checkout lease as it
 * does the built-in ones, and the engine runs it starts take the lease it holds.
 *
 * An exclusive one takes `--mode gpu` too, unless its schema has a mode or timed of its own: the
 * GPU captures it starts would otherwise wait for the GPU holding the checkout lease it hands them,
 * a lock cycle they refuse (GPU_NOT_INHERITED). With it, the handler runs in a turn (withTurn) that
 * takes a slot of the GPU lease (all of it with `--timed`), setting the checkout lease down while
 * it waits, and its children inherit the GPU grant through its context's admission.
 *
 * @param options - The operation's definition, as `define` takes it
 */
export function defineProjectOperation<S extends z.ZodRawShape>(options: Definition<S>): void {
  const exclusive = options.exclusive ?? options.job === true
  define({ ...options, exclusive })
  const registry = operationRegistry()
  const defined = present(registry.get(options.name), 'the operation just defined')
  const { shape } = defined.schema
  if (exclusive && !('mode' in shape) && !('timed' in shape))
    registry.set(options.name, withGpuMode(defined))
}
