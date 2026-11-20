import { gpuPool, inheritsGrant, ToolError, withGpu, type SlotOptions } from 'dev-runtime'

import type { Context } from './operations.ts'

/**
 * Runs `action` holding the machine's GPU lease when `render` draws on the card (gpu), as withGpu
 * does, but waits its turn for the GPU with its own checkout lease set down, then takes it back at
 * the front of the checkout's line before `action`: a drawn run queued behind other checkouts' runs
 * for many minutes would otherwise hold its checkout all that time, failing its commits, formatting
 * and gate RESOURCE_BUSY.
 *
 * Why the leases can't deadlock: only a process that took its checkout lease itself sets it down,
 * and it holds nothing else then (no GPU, no engine slot), so its GPU wait blocks no one. Once it
 * holds the GPU it waits for its checkout only on the current holder, an operation that holds no
 * GPU and doesn't wait for one (a GPU waiter holds no checkout lease), so that wait ends. A launch
 * inside a GPU holder's processes (render run --mode gpu's engine run) inherits the grant and sets
 * nothing down. A launch handed a checkout lease without the GPU (render run in software, network
 * run) fails at once rather than wait for the GPU: it can't set down its parent's lease, which the
 * parent and any sibling still hold, and waiting with it held, while the parent holds an engine
 * slot, would let an exclusive operation queued on the checkout wait on that slot, and the parent
 * on it. The cost: while a run that got the GPU waits for its checkout, the card sits idle.
 */
export function withGpuTurn<T>(
  ctx: Pick<Context, 'ws' | 'checkout'>,
  render: string,
  options: Omit<SlotOptions, 'pool'>,
  action: (env: Readonly<Record<string, string | undefined>>) => Promise<T>,
): Promise<T> {
  const { checkout } = ctx
  if (render !== 'gpu' || checkout === undefined || inheritsGrant(gpuPool(), options.env))
    return withGpu(ctx.ws, render, options, action)
  if (checkout.handedOver)
    return Promise.reject(
      new ToolError(
        'GPU_NOT_INHERITED',
        `${options.operation ?? 'This run'} draws on the GPU inside a command that handed it the checkout lease but holds no GPU lease, so it can neither wait for the GPU with its parent's checkout lease held nor set that down. Give the parent the GPU (render run --mode gpu) or run this outside it.`,
      ),
    )
  checkout.setDown()
  return withGpu(ctx.ws, render, options, async (env) => {
    await checkout.takeBack({
      signal: options.signal,
      meanwhile: 'the GPU it holds sits idle meanwhile',
    })
    return action(env)
  })
}
