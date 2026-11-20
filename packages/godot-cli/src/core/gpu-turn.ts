import { join } from 'node:path'

import { gpuPool, inheritsGrant, ToolError, withGpu, type GpuOptions } from 'dev-runtime'

import { godotPool } from './engine-limits.ts'
import { handedOver } from './handed-over.ts'
import type { Context } from './operations.ts'

type Env = Readonly<Record<string, string | undefined>>

/**
 * Why a run that must wait for the GPU, seeing `env`, can't: it runs inside a command holding a
 * lock the GPU's holder may need (a Godot slot, or the checkout lease handed down), so the wait
 * could close a cycle. Null when it may wait.
 */
function gpuWaitRefusal(ctx: Pick<Context, 'ws' | 'checkout'>, env: Env): string | null {
  if (inheritsGrant(godotPool(ctx.ws), env))
    return "inside a command that holds one of the repository's Godot slots but not the GPU lease (render run in software, or network run without --mode gpu), so its wait for the GPU would hold that slot, which the GPU's holder may be waiting on. Start that command with --mode gpu (render run --mode gpu or network run --mode gpu), which takes the GPU before its slot and hands it down, or run this outside it"
  const handed =
    ctx.checkout === undefined
      ? handedOver(join(ctx.ws.state, 'locks/workspace'), env)
      : ctx.checkout.handedOver
  if (handed)
    return "inside an operation that handed it the checkout lease (an extension operation, compare builds, merge's refresh), without --mode gpu, so it holds no GPU lease to hand down and its wait for the GPU would hold that checkout lease, which the GPU's holder may be waiting on. Start that operation with --mode gpu (image compare-builds --mode gpu, or an extension operation's --mode gpu), which takes the GPU before its checkout lease and hands it down, or run this on its own, outside the operation"
  return null
}

/**
 * Runs `action` holding the machine's GPU lease when `render` draws on the card (gpu), as withGpu
 * does (both of its slots when `options.timed`), but waits its turn for the GPU with its own
 * checkout lease set down, then takes it back at the front of the checkout's line before `action`:
 * a drawn run queued behind other checkouts' runs for many minutes would otherwise hold its
 * checkout all that time, failing its commits, formatting and gate RESOURCE_BUSY.
 *
 * Lock order is the GPU, then the checkout lease, then engine slots; a run that can't keep it fails
 * at once (GPU_NOT_INHERITED) rather than wait. A run waiting for the GPU so holds nothing: its own
 * checkout lease is set down, and it refuses to wait inside a command holding a Godot slot or a
 * handed-down checkout lease (gpuWaitRefusal), either of which the GPU's holder may be waiting on,
 * an exclusive operation queued on the checkout waiting in turn on a slot. A run whose parent holds
 * the GPU inherits its grant and waits for nothing. So a GPU holder waits for its checkout only on
 * an operation that neither holds nor waits for the GPU, and that wait ends; takeBack's backstop
 * fails it naming the holder should a missed cycle hold it. The cost: while a run that got the GPU
 * waits for its checkout, the card sits idle.
 */
export function withGpuTurn<T>(
  ctx: Pick<Context, 'ws' | 'checkout'>,
  render: string,
  options: GpuOptions,
  action: (env: Readonly<Record<string, string | undefined>>) => Promise<T>,
): Promise<T> {
  const env = options.env ?? process.env
  if (render !== 'gpu' || inheritsGrant(gpuPool(), env))
    return withGpu(ctx.ws, render, options, action)
  const refusal = gpuWaitRefusal(ctx, env)
  if (refusal !== null)
    return Promise.reject(
      new ToolError(
        'GPU_NOT_INHERITED',
        `${options.operation ?? 'This run'} draws on the GPU ${refusal}.`,
      ),
    )
  const { checkout } = ctx
  if (checkout === undefined) return withGpu(ctx.ws, render, options, action)
  checkout.setDown()
  return withGpu(ctx.ws, render, options, async (granted) => {
    await checkout.takeBack({
      signal: options.signal,
      meanwhile: 'the GPU it holds sits idle meanwhile',
    })
    return action(granted)
  })
}
