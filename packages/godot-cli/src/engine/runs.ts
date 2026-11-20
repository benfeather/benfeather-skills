import { run, requireSuccess, withSlots } from 'dev-runtime'
import { z } from 'zod'

import { config } from '../core/config.ts'
import { godotPool } from '../core/engine-limits.ts'
import { privateCommand } from '../core/environment.ts'
import { withGpuTurn } from '../core/gpu-turn.ts'
import { define, jobOf } from '../core/operations.ts'
import { vulkanPinning } from './visuals.ts'

define({
  name: 'network run',
  description:
    "Run a command in a private network namespace with loopback up, so a Godot run in it binds none of the editor's or other agents' ports; the command follows --. It takes one slot of the machine's Godot pool and, with --mode gpu, first the whole of the machine's GPU lease, across every checkout and repository, as the command may time frames, which another job's drawing would spoil: it waits its turn and says which job holds it. That wait can outlast a shell's foreground timeout, which kills the run and loses its place: start a --mode gpu run with job start, which waits its turn however long, and follow it with job wait. A godot-dev launch inside it inherits both rather than taking them again; one drawing on the GPU inside a run without --mode gpu fails GPU_NOT_INHERITED rather than wait for the GPU holding the slot.",
  schema: z
    .object({
      forward: z
        .array(z.string())
        .min(1)
        .describe('The command and its arguments, given after --.'),
      mode: z
        .enum(['none', 'gpu'])
        .default('none')
        .describe(
          "none: no GPU lease; gpu: take the machine's GPU lease before the Godot slot and hold it for the command, so a godot-dev launch inside it drawing on the card (engine run --render gpu) inherits it. Default none.",
        ),
      timeout: z.coerce
        .number()
        .positive()
        .default(300)
        .describe('Seconds before the command is stopped; default 300.'),
    })
    .strict(),
  job: true,
  dev: true,
  handler: (ctx, input) =>
    withGpuTurn(ctx, input.mode, { ...ctx, timed: true }, (gpuEnv) =>
      withSlots(
        ctx.ws,
        1,
        { env: gpuEnv, signal: ctx.signal, pool: godotPool(ctx.ws) },
        async (env) =>
          requireSuccess(
            await run(privateCommand(input.forward), {
              cwd: ctx.ws.root,
              env: { ...env, ...config(ctx.ws).engine.environment, GODOT_MCP_RUNTIME: '0' },
              signal: ctx.signal,
              timeoutMs: input.timeout * 1000,
              log: jobOf(ctx).log('network_command'),
            }),
          ),
      ),
    ),
})
define({
  name: 'render run',
  description:
    "Run a command on a private virtual display, so a Godot copy can draw and save screenshots without the human's screen; the command follows --. An engine run inside it draws on its display unless given render. It takes one slot of the machine's Godot pool and, with --mode gpu, first the whole of the machine's GPU lease, across every checkout and repository, as the command may time frames, which another job's drawing would spoil: it waits its turn and says which job holds it. That wait can outlast a shell's foreground timeout, which kills the run and loses its place: start a --mode gpu run with job start, which waits its turn however long, and follow it with job wait. A godot-dev launch inside it inherits both rather than taking them again; one drawing on the GPU inside a software run fails GPU_NOT_INHERITED rather than wait for the GPU holding the slot.",
  schema: z
    .object({
      forward: z
        .array(z.string())
        .min(1)
        .describe('The command and its arguments, given after --.'),
      mode: z
        .enum(['software', 'gpu'])
        .default('software')
        .describe(
          `software: Vulkan on the CPU; gpu: the graphics card, for heavy scenes and timings, holding the GPU lease. Default software. ${vulkanPinning}`,
        ),
      timeout: z.coerce
        .number()
        .positive()
        .default(600)
        .describe('Seconds before the command is stopped; default 600.'),
    })
    .strict(),
  job: true,
  dev: true,
  handler: async (ctx, input) => {
    const { withDisplay } = await import('./visuals.ts')
    const { markProvidedDisplay } = await import('./provided-display.ts')
    return withGpuTurn(ctx, input.mode, { ...ctx, timed: true }, (gpuEnv) =>
      withSlots(
        ctx.ws,
        1,
        { env: gpuEnv, signal: ctx.signal, pool: godotPool(ctx.ws) },
        (slotEnv) =>
          withDisplay(input.mode, slotEnv, ctx.signal, async (env) =>
            requireSuccess(
              await run(input.forward, {
                cwd: ctx.ws.root,
                env: markProvidedDisplay(env),
                signal: ctx.signal,
                timeoutMs: input.timeout * 1000,
                log: jobOf(ctx).log('capture'),
              }),
            ),
          ),
      ),
    )
  },
})
