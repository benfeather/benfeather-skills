// The machine's GPU lease. Every run that draws on the graphics card holds it, across every
// checkout, repository and tool on the machine: godot-dev's scenario run --render gpu (or a recipe
// that pins gpu) and render run --mode gpu, blender-dev's EEVEE and Workbench renders and GPU
// bakes. It is a slot pool (slots.ts) sized to the card (gpu-pool.ts: as many drawn runs as its
// memory holds), beside the repositories' engine slot pools: a run that only makes pictures takes
// one, so several share the card, as a settled shot is the same however busy the card is. A timed
// run takes them all and so has the card to itself: another job's drawing once doubled
// frame_siege's GPU times unseen. Builds may size it differently (GODOT_DEV_GPU_SLOTS, an older
// build's 2): a record that took all of its size holds the whole lease at any (Pool.unsized). A run waits for it in turn and says which
// job holds it; a launch inside the holder's processes shares its grant. Lock order is the GPU,
// then engine slots: a launch inside one holding an engine slot but not the GPU fails
// GPU_NOT_INHERITED rather than wait for the GPU holding that slot (heldSlotRefusal).

import { gpuPool, gpuSize, timedSize } from './gpu-pool.ts'
import { inherited } from './slot-holder.ts'
import { repositoryPool } from './slot-pool.ts'
import { inheritsGrant, withSlots, type SlotOptions } from './slots.ts'
import { ToolError } from './tool-error.ts'
import type { Workspace } from './workspace.ts'

/** How a run takes the GPU lease: as a slot launch does, and whether it times frames. */
export type GpuOptions = Omit<SlotOptions, 'pool'> & {
  /**
   * It times frames (or may), so it takes every slot and draws alone. A launch inside a holder's
   * processes shares that holder's grant as it is, whichever it asks. Default false: one slot.
   */
  readonly timed?: boolean | undefined
}

/**
 * Why a launch seeing `env` (else this process's environment) may not wait for the GPU lease: it
 * runs inside a command holding one of the repository's engine slots but not the GPU, so its wait
 * would hold that slot, which the GPU's holder may be waiting on, a cycle. Null when it inherits
 * the GPU or holds no slot.
 */
export function heldSlotRefusal(
  ws: Workspace,
  env?: Readonly<Record<string, string | undefined>>,
): string | null {
  if (inheritsGrant(gpuPool(), env)) return null
  const parent = inherited(repositoryPool(ws), env)
  if (parent === undefined) return null
  return `inside a command that holds one of the repository's engine slots but not the GPU lease (${parent.operation}, pid ${String(parent.pid)}: render run in software, network run without --mode gpu, or blender-dev run without --gpu), so its wait for the GPU would hold that slot, which the GPU's holder may be waiting on. Start that command with --mode gpu (render run --mode gpu or network run --mode gpu; blender-dev run --gpu), which takes the GPU before its slot and hands it down, or run this outside it`
}

/**
 * Runs `action` holding the GPU lease when `render` draws on the card (gpu), else at once. A launch
 * inside a command holding an engine slot but not the GPU fails GPU_NOT_INHERITED at once
 * (heldSlotRefusal) rather than queue for it.
 */
export function withGpu<T>(
  ws: Workspace,
  render: string,
  options: GpuOptions,
  action: (env: Readonly<Record<string, string | undefined>>) => Promise<T>,
): Promise<T> {
  if (render !== 'gpu') return action(options.env ?? {})
  const { timed, ...slotOptions } = options
  const refusal = heldSlotRefusal(ws, slotOptions.env)
  if (refusal !== null)
    return Promise.reject(
      new ToolError(
        'GPU_NOT_INHERITED',
        `${options.operation ?? 'This run'} draws on the GPU ${refusal}.`,
      ),
    )
  const sized = gpuSize()
  const alone = timed === true && !inheritsGrant(gpuPool(sized), slotOptions.env)
  const pool = gpuPool(alone ? timedSize(sized) : sized)
  return withSlots(ws, alone ? pool.size : 1, { ...slotOptions, pool }, (env) => action(env))
}
