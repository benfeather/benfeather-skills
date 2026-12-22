import {
  admit,
  requireSuccess,
  runAdmitted,
  type Admission,
  type Render,
} from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { config } from '../core/config.ts'
import { holderName, insideOf } from '../core/engine-admission.ts'
import { engineClaims, type ClaimBasis } from '../core/engine-limits.ts'
import { networkVariable, privateCommand } from '../core/environment.ts'
import { define, jobOf, type Context } from '../core/operations.ts'
import { vulkanPinning } from './visuals.ts'

/**
 * Runs `launch` admitted as a wrapper: the one engine it expects (`claim`) counted against the
 * memory budget, drawn as `render` asks, with the card to itself when `timed`, so a frame timing
 * inside it counts no other job's drawing. Its command runs uncapped (runAdmitted's `wrapper`), as
 * it may start several Godots. A godot-cli launch inside it takes what it holds; one needing more
 * takes what is free or fails RESOURCE_BUSY at once.
 * @param ctx - The operation's context.
 * @param wrapper - The wrapper.
 * @param launch - The launch.
 * @returns The t.
 */
function asWrapper<T>(
  ctx: Context,
  wrapper: Readonly<{
    operation: string
    render: Render | 'none'
    timed: boolean
    claim: ClaimBasis
  }>,
  launch: (held: Admission) => Promise<T>,
): Promise<T> {
  const render = wrapper.render === 'none' ? undefined : wrapper.render
  const run = {
    operation: holderName(ctx, wrapper.operation),
    render,
    timed: render === 'gpu' && wrapper.timed,
    engines: engineClaims(ctx.ws, 1, { claim: wrapper.claim }),
    inside: insideOf(ctx),
  } as const
  return admit(ctx.ws, run, launch)
}

define({
  name: 'network run',
  description:
    "Run a command in a private network namespace with loopback up, so a Godot run in it binds none of the editor's or other agents' ports; the command follows --. On macOS it plays on the machine's loopback instead, whose ports it shares, and reaches nothing else. Every engine run it starts plays on that network and under this run's checkout lease, so copies of one project can talk to each other: a script that starts a host in the background, then a client once the host is ready, each with engine run, then waits for both. It takes one slot of the machine's Godot pool and, with --mode gpu, first a slot of the machine's GPU lease, across every checkout and repository (all of it with --timed, for a command that times frames, which another job's drawing would spoil): it waits its turn and says which job holds it. That wait can outlast a shell's foreground timeout, which kills the run and loses its place: start a --mode gpu run with job start, which waits its turn however long, and follow it with job wait. The slot comes with one engine's claim of the machine's engine memory, counted against its budget while the command runs; the command itself runs under no memory cap, as it may start several Godots. A godot-cli launch inside it takes what it holds rather than taking it again, capped as its own engine; one needing more slots or memory than the run holds takes what is free or fails at once (RESOURCE_BUSY, or LOW_MEMORY under the memory floor), naming this run, since nothing waits inside a claim; and one drawing on the GPU inside a run without --mode gpu fails GPU_NOT_INHERITED rather than wait for the GPU holding the slot.",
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
          "none: no GPU lease; gpu: take the machine's GPU lease before the Godot slot and hold it for the command, so a godot-cli launch inside it drawing on the card (engine run --render gpu) inherits it. Default none.",
        ),
      timed: z
        .boolean()
        .default(false)
        .describe(
          'The command times frames: with --mode gpu, it takes the whole GPU lease and draws alone. Default false: it shares the card with other drawn runs.',
        ),
      timeout: z.coerce
        .number()
        .positive()
        .default(300)
        .describe('Seconds before the command is stopped; default 300.'),
    })
    .strict(),
  job: true,
  exclusive: true,
  dev: true,
  handler: (ctx, input) =>
    asWrapper(
      ctx,
      { operation: 'network run', render: input.mode, timed: input.timed, claim: 'headless' },
      async (held) =>
        requireSuccess(
          await runAdmitted(held, input.forward, {
            cwd: ctx.ws.root,
            env: {
              ...config(ctx.ws).engine.environment,
              GODOT_MCP_RUNTIME: '0',
              [networkVariable]: '1',
            },
            signal: ctx.signal,
            timeoutMs: input.timeout * 1000,
            log: jobOf(ctx).log('network_command'),
            wrap: privateCommand,
            wrapper: true,
          }),
        ),
    ),
})
define({
  name: 'render run',
  description:
    "Run a command on a private virtual display, so a Godot copy can draw and save screenshots without the human's screen; the command follows --. On macOS, which has no private display, use --mode gpu, as software fails with RENDERER_UNAVAILABLE, and start each Godot with godot-cli engine run, which draws with no window: a godot started directly opens one on the desktop. An engine run inside it draws on its display unless given render. It takes one slot of the machine's Godot pool and, with --mode gpu, first a slot of the machine's GPU lease, across every checkout and repository (all of it with --timed, for a command that times frames, which another job's drawing would spoil): it waits its turn and says which job holds it. That wait can outlast a shell's foreground timeout, which kills the run and loses its place: start a --mode gpu run with job start, which waits its turn however long, and follow it with job wait. The slot comes with one engine's claim of the machine's engine memory, counted against its budget while the command runs; the command itself runs under no memory cap, as it may start several Godots. A godot-cli launch inside it takes what it holds rather than taking it again, capped as its own engine; one needing more slots or memory than the run holds takes what is free or fails at once (RESOURCE_BUSY, or LOW_MEMORY under the memory floor), naming this run, since nothing waits inside a claim; and one drawing on the GPU inside a software run fails GPU_NOT_INHERITED rather than wait for the GPU holding the slot.",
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
          `software: Vulkan on the CPU; gpu: the graphics card, for heavy scenes and timings, holding a slot of the GPU lease. Default software. ${vulkanPinning}`,
        ),
      timed: z
        .boolean()
        .default(false)
        .describe(
          'The command times frames: with --mode gpu, it takes the whole GPU lease and draws alone. Default false: it shares the card with other drawn runs.',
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
    const { runOnDisplay } = await import('./display-process.ts')
    const { markProvidedDisplay } = await import('./provided-display.ts')
    return asWrapper(
      ctx,
      { operation: 'render run', render: input.mode, timed: input.timed, claim: 'drawn' },
      async (held) =>
        requireSuccess(
          await runOnDisplay(
            { render: input.mode, env: held.env, signal: ctx.signal },
            (env, failOn) =>
              runAdmitted(held, input.forward, {
                cwd: ctx.ws.root,
                env: markProvidedDisplay(env),
                signal: ctx.signal,
                timeoutMs: input.timeout * 1000,
                log: jobOf(ctx).log('capture'),
                wrapper: true,
                ...failOn,
              }),
          ),
        ),
    )
  },
})
