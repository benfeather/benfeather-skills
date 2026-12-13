// What scene views leaves beside its shots: views.json, and a sheet with a captioned row per view
// of its concept, its before shot and its shot, so a look change is judged side by side.
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { requireSuccess, run } from '@benfeather-skills/engine-runtime'

import { localPath } from '../core/context.ts'
import { jobOf, type Context } from '../core/operations.ts'
import { contactSheet } from '../engine/visuals.ts'
import { magickOptions } from '../image/magick.ts'
import { viewPlace, type View } from './views-file.ts'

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
    columns: rows[0]?.length ?? 1,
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
