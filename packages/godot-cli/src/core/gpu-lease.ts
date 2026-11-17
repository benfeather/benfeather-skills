// The machine's GPU lease. Every run that draws on the graphics card (scenario run --render gpu or
// a recipe that pins gpu, render run --mode gpu) holds it, one at a time across every checkout and
// repository on the machine, so a run that times frames has the card to itself: another job's
// drawing once doubled frame_siege's GPU times unseen. A run waits for it in turn and says which
// job holds it; a launch inside the holder's processes shares its grant. It is a slot pool of one
// slot (slots.ts), beside the repositories' Godot pools.

import { join } from 'node:path'

import type { Workspace } from './context.ts'
import { poolsRoot, type Pool } from './slot-pool.ts'
import { withSlots, type SlotOptions } from './slots.ts'

const gpuPool = (): Pool => ({
  directory: join(poolsRoot(), 'gpu'),
  size: 1,
  variable: 'GODOT_DEV_GPU_HELD',
  wanted: () => 'the GPU',
})

/** Runs `action` holding the GPU lease when `render` draws on the card (gpu), else at once. */
export function withGpu<T>(
  ws: Workspace,
  render: string,
  options: SlotOptions,
  action: (env: Readonly<Record<string, string | undefined>>) => Promise<T>,
): Promise<T> {
  if (render !== 'gpu') return action(options.env ?? {})
  return withSlots(ws, 1, { ...options, pool: gpuPool() }, (env) => action(env))
}
