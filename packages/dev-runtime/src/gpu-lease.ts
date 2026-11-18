// The machine's GPU lease. Every run that draws on the graphics card holds it, one at a time across
// every checkout, repository and tool on the machine: godot-dev's scenario run --render gpu (or a
// recipe that pins gpu) and render run --mode gpu, blender-dev's EEVEE and Workbench renders and
// GPU bakes. A run that times frames has the card to itself: another job's drawing once doubled
// frame_siege's GPU times unseen. A run waits for it in turn and says which job holds it; a launch
// inside the holder's processes shares its grant. It is a slot pool of one slot (slots.ts), beside
// the repositories' engine slot pools.

import { join } from 'node:path'

import { poolsRoot, type Pool } from './slot-pool.ts'
import { withSlots, type SlotOptions } from './slots.ts'
import type { Workspace } from './workspace.ts'

/** The machine's one-slot GPU pool, which every repository and tool shares. */
export function gpuPool(): Pool {
  return {
    directory: join(poolsRoot(), 'gpu'),
    size: 1,
    source: 'the one graphics card',
    variable: 'GODOT_DEV_GPU_HELD',
    wanted: () => 'the GPU',
    marksJob: false,
  }
}

/** Runs `action` holding the GPU lease when `render` draws on the card (gpu), else at once. */
export function withGpu<T>(
  ws: Workspace,
  render: string,
  options: Omit<SlotOptions, 'pool'>,
  action: (env: Readonly<Record<string, string | undefined>>) => Promise<T>,
): Promise<T> {
  if (render !== 'gpu') return action(options.env ?? {})
  return withSlots(ws, 1, { ...options, pool: gpuPool() }, (env) => action(env))
}
