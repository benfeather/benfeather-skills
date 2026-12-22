// What scene views leaves beside its shots: views.json, and a sheet with a captioned row per view
// of its concept, its before shot and its shot, so a look change is judged side by side.
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { requireSuccess, run } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { localPath } from '../core/context.ts'
import { valueAt } from '../core/narrow.ts'
import { jobOf, type Context } from '../core/operations.ts'
import { contactSheet } from '../engine/visuals.ts'
import { magickOptions } from '../image/magick.ts'
import { viewPlace, type View } from './views-file.ts'

const shotRecord = z.looseObject({
  name: z.string(),
  path: z.string(),
  size: z.tuple([z.number(), z.number()]),
  mean: z.number(),
  std: z.number(),
  gpu_ms: z.number().optional(),
  settle: z.looseObject({ frames: z.number(), steady: z.boolean() }),
})

/** What gd/capture_views.gd reports: each shot saved, none when it failed before the first. */
export const viewsOutcome = z.looseObject({ shots: z.array(shotRecord).default([]) })

/** A shot as gd/capture_views.gd records it. */
export type ShotRecord = z.infer<typeof shotRecord>

/**
 * A shot's GPU time as its line gives it. No frame draws in 0 ms: that is a driver with no GPU
 * timestamps, as Godot's Metal one has none.
 * @param ms - The mean ms a frame took to draw.
 * @returns The time, or that there is none.
 */
const gpuTime = (ms: number): string =>
  ms === 0
    ? 'gpu time not measured: this driver gives none'
    : `gpu ${ms.toFixed(2)} ms/frame (drawing, presenting not included)`

/**
 * The shots as the text result lists them: each PNG, how it settled, its luma and its GPU time
 * when measured, and a warning when any hit the settle's cap.
 * @param shots - The shots.
 * @returns The lines, and the warning when any did not settle.
 */
export function shotLines(shots: readonly ShotRecord[]): { shots: string[]; warning?: string } {
  const lines = shots.map((shot) => {
    const settled = shot.settle.steady ? 'settled' : 'NOT settled'
    const gpu = shot.gpu_ms === undefined ? '' : `  ${gpuTime(shot.gpu_ms)}`
    return `${shot.path}  ${settled} after ${shot.settle.frames} frames  luma mean ${shot.mean.toFixed(1)} std ${shot.std.toFixed(1)}${gpu}`
  })
  const unsettled = shots.filter((shot) => !shot.settle.steady).length
  return unsettled > 0
    ? {
        shots: lines,
        warning: `${unsettled} views hit the settle's cap before their picture settled`,
      }
    : { shots: lines }
}

/** A saved shot, as the sheet needs it. */
export type SavedShot = Readonly<{ name: string; path: string }>

/** One tile of a row: its image, or null for a gap, and its caption. */
export type Tile = Readonly<{ image: string | null; caption: string }>

/**
 * Each view's row: its concept when any view has one, its before shot when a before folder is
 * given, then its shot. A missing image leaves a captioned gap, so the columns stay aligned.
 *
 * @param views - The views shot, with their shots by name.
 * @param shots - The shots saved.
 * @param sources - Where a concept is found, and the before folder.
 * @param sources.concept - The file a view's concept names, or null when it names none.
 * @param sources.before - The before folder, if any.
 * @returns The rows, in the views' order.
 */
export function sheetRows(
  views: readonly View[],
  shots: readonly SavedShot[],
  sources: Readonly<{ concept: (view: View) => string | null; before: string | undefined }>,
): Tile[][] {
  const concepts = views.some((each) => each.concept !== undefined)
  return views.map((view) => {
    const shot = shots.find((each) => each.name === view.name)
    const row: Tile[] = []
    if (concepts) row.push({ image: sources.concept(view), caption: `${view.name} concept` })
    if (sources.before !== undefined) {
      const before = join(sources.before, `${view.name}.png`)
      row.push({ image: existsSync(before) ? before : null, caption: `${view.name} before` })
    }
    const place = viewPlace(view)
    row.push({
      image: shot?.path ?? null,
      caption: `${view.name}${sources.before === undefined ? '' : ' after'}${place === '' ? '' : ` ${place}`}`,
    })
    return row
  })
}

/**
 * Draws the sheet into `out`/sheet.png, a row per view (sheetRows).
 * @param ctx - The operation's context.
 * @param made - The views, their shots, the before folder and the output folder.
 * @returns The sheet's path.
 */
export async function viewsSheet(
  ctx: Context,
  made: Readonly<{
    views: readonly View[]
    shots: readonly SavedShot[]
    before: string | undefined
    out: string
  }>,
): Promise<string> {
  const before = made.before === undefined ? undefined : localPath(ctx.ws, made.before, true)
  const rows = sheetRows(made.views, made.shots, {
    concept: (view) => (view.concept === undefined ? null : localPath(ctx.ws, view.concept)),
    before,
  })
  const gap = join(jobOf(ctx).directory, 'gap.png')
  requireSuccess(await run(['magick', '-size', '480x270', 'xc:#303030', gap], magickOptions(ctx)))
  const tiles = rows.flat().map((tile) => {
    const image = tile.image !== null && existsSync(tile.image) ? tile.image : gap
    return `${image}=${image === gap ? `${tile.caption} (none)` : tile.caption}`
  })
  const { output } = await contactSheet(ctx, {
    out: join(made.out, 'sheet.png'),
    overwrite: true,
    images: tiles,
    names: false,
    native: false,
    columns: valueAt(rows, 0).length,
  })
  return output
}

/**
 * Writes views.json in `out`: the renderer and each shot's record.
 * @param out - The output folder.
 * @param manifest - The renderer and the shots.
 * @returns Its path.
 */
export function writeViewsManifest(
  out: string,
  manifest: Readonly<{ renderer: string; shots: readonly unknown[] }>,
): string {
  const path = join(out, 'views.json')
  writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`)
  return path
}
