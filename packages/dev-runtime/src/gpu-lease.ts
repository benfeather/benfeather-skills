// The machine's GPU lease. Every run that draws on the graphics card holds it, across every
// checkout, repository and tool on the machine: godot-dev's scenario run --render gpu (or a recipe
// that pins gpu) and render run --mode gpu, blender-dev's EEVEE and Workbench renders and GPU
// bakes. It is a slot pool of two slots (slots.ts), beside the repositories' engine slot pools: a
// run that only makes pictures takes one, so two share the card, as a settled shot is the same
// however busy the card is. A timed run takes both and so has the card to itself: another job's
// drawing once doubled frame_siege's GPU times unseen. A run waits for it in turn and says which
// job holds it; a launch inside the holder's processes shares its grant.

import { gpuPool } from './slot-pool.ts'
import { inheritsGrant, withSlots, type SlotOptions } from './slots.ts'
import type { Workspace } from './workspace.ts'

/** How a run takes the GPU lease: as a slot launch does, and whether it times frames. */
export type GpuOptions = Omit<SlotOptions, 'pool'> & {
  /**
   * It times frames (or may), so it takes every slot and draws alone. A launch inside a holder's
   * processes shares that holder's grant as it is, whichever it asks. Default false: one slot.
   */
  readonly timed?: boolean | undefined
}

/** Runs `action` holding the GPU lease when `render` draws on the card (gpu), else at once. */
export function withGpu<T>(
  ws: Workspace,
  render: string,
  options: GpuOptions,
  action: (env: Readonly<Record<string, string | undefined>>) => Promise<T>,
): Promise<T> {
  if (render !== 'gpu') return action(options.env ?? {})
  const { timed, ...slotOptions } = options
  const pool = gpuPool()
  const alone = timed === true && !inheritsGrant(pool, slotOptions.env)
  return withSlots(ws, alone ? pool.size : 1, { ...slotOptions, pool }, (env) => action(env))
}
