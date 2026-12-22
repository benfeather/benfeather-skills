// The full-size frames a walk keeps: those its sheets or its report name, out of the drawing's
// folder, which holds every frame and goes when the walk is done.
import { copyFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import type { Context } from '../core/operations.ts'
import { heatmap } from '../image/measure.ts'
import { decodeImage, encodeImage } from '../image/raster.ts'
import type { Flag } from './walk-report.ts'

/** Where the drawing left each run's frames, the output folder, and the folder in it that keeps
 * some. */
export type FrameFolders = Readonly<{ first: string; repeat: string; out: string; kept: string }>

/** An image that shows a flag, and what it is of. */
export type FlagImage = Readonly<{ path: string; what: string; frame: number }>

const frameName = (index: number): string => String(index).padStart(5, '0')

/**
 * A frame's image in a folder of frames.
 * @param dir - The folder.
 * @param index - The frame.
 * @returns Its path.
 */
export const framePath = (dir: string, index: number): string =>
  join(dir, `${frameName(index)}.jpg`)

/**
 * The images a flag is judged from, in the order a sheet tiles them: its peak frame; before a
 * change between frames (blink, still) the frame it changed from; and after a run-flicker's, the
 * repeat's frame and a heatmap of where the two differ.
 * @param dir - The folder of kept frames.
 * @param flag - The flag.
 * @returns The images.
 */
export function flagImages(dir: string, flag: Pick<Flag, 'kind' | 'peak'>): FlagImage[] {
  const { kind, peak } = flag
  const shown = { path: framePath(dir, peak), what: '', frame: peak }
  if (kind === 'blink' || kind === 'still')
    return [{ path: framePath(dir, peak - 1), what: 'before', frame: peak - 1 }, shown]
  if (kind !== 'run-flicker') return [shown]
  const beside = (what: string, extension: string) => ({
    path: join(dir, `${frameName(peak)}-${what}.${extension}`),
    what,
    frame: peak,
  })
  return [shown, beside('repeat', 'jpg'), beside('difference', 'png')]
}

/**
 * The frames a walk keeps: each one sampled, and each one a flag names or is judged from.
 * @param sampled - The sampled frames.
 * @param flags - The flags.
 * @returns The frames, ascending.
 */
export function keptFrames(
  sampled: readonly number[],
  flags: readonly Pick<Flag, 'kind' | 'first' | 'last' | 'peak'>[],
): number[] {
  const named = flags.flatMap((flag) => [
    flag.first,
    flag.last,
    ...flagImages('', flag).map((image) => image.frame),
  ])
  return [...new Set([...sampled, ...named])].toSorted((a, b) => a - b)
}

/** The frames and sheets a walk writes, by name. */
const walkImage = /^(?:\d{5}(?:-repeat|-difference)?|sheet-\d+|flagged(?:-\d+)?)\.(?:jpg|png)$/u

/**
 * Removes the frames and sheets an earlier walk left in the output folder, so none is read as this
 * walk's.
 * @param out - The output folder.
 * @param kept - Its folder of kept frames, created.
 */
function clearEarlierWalk(out: string, kept: string): void {
  mkdirSync(kept, { recursive: true })
  for (const dir of [out, kept])
    for (const name of readdirSync(dir)) if (walkImage.test(name)) rmSync(join(dir, name))
}

/**
 * Copies the frames to keep out of the drawing, with the repeat's frame and the difference heatmap
 * of each run-flicker flag's peak. An earlier walk's frames and sheets there go first.
 * @param ctx - The operation's context.
 * @param keep - What to keep.
 * @param keep.frames - The frames to keep (keptFrames).
 * @param keep.flags - The flags.
 * @param folders - Where the frames are, and where to keep them.
 */
export async function keepFrames(
  ctx: Context,
  { frames, flags }: Readonly<{ frames: readonly number[]; flags: readonly Flag[] }>,
  folders: FrameFolders,
): Promise<void> {
  clearEarlierWalk(folders.out, folders.kept)
  for (const index of frames)
    copyFileSync(framePath(folders.first, index), framePath(folders.kept, index))
  for (const flag of flags) {
    const [first, repeat, difference] = flagImages(folders.kept, flag)
    if (first === undefined || repeat === undefined || difference === undefined) continue
    copyFileSync(framePath(folders.repeat, flag.peak), repeat.path)
    // oxlint-disable-next-line eslint/no-await-in-loop -- one ImageMagick run at a time
    const [a, b] = [await decodeImage(ctx, first.path), await decodeImage(ctx, repeat.path)]
    // oxlint-disable-next-line eslint/no-await-in-loop -- one ImageMagick run at a time
    await encodeImage(ctx, heatmap({ a, b }, []), difference.path)
  }
}
