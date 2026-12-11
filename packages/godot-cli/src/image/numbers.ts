// The image stats and image diff commands: a screenshot's colour, or its change from another, per
// named region, measured instead of judged by eye.
import { ToolError } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { define, jobOf, type Context } from '../core/operations.ts'
import { outputPath, overwriteField } from '../output/output-path.ts'
import { boxHelp, parseRegions, resolveBox, wholeImage, type Region } from './box.ts'
import { heatmap, regionDiff, regionStats, type Colour } from './measure.ts'
import { imageArgument } from './paths.ts'
import { decodeImage, encodeImage, type Raster } from './raster.ts'

const imageHelp =
  "in this checkout, in the project's user:// folder (a user:// path or its resolved one) or (from a worktree) anywhere in the main checkout or a checkout holding this one"
const regionField = z
  .array(z.string())
  .default([])
  .describe(`A region to measure, NAME=${boxHelp} Repeatable; the whole image unless given.`)

function load(ctx: Context, image: string): Promise<Raster> {
  return decodeImage(ctx, imageArgument(ctx, image).source)
}

/**
 * The regions given, the whole image when none, each resolved against the raster's size.
 * @param regions - The regions.
 * @param raster - The raster.
 * @returns The regions given, the whole image when none, each resolved against the raster's size.
 */
function boxes(regions: readonly string[], raster: Raster) {
  const named: readonly Region[] = regions.length === 0 ? [wholeImage] : parseRegions(regions)
  return named.map((region) => ({
    name: region.name,
    box: resolveBox(region.spec, raster.width, raster.height),
  }))
}

const shown = (found: Colour) => `${found.r},${found.g},${found.b} luma ${found.luma}`
const corners = (box: Readonly<{ x0: number; y0: number; x1: number; y1: number }>) =>
  `${box.x0},${box.y0},${box.x1},${box.y1}`

type StatsData = Readonly<{
  image: string
  size: readonly [number, number]
  hot: number
  regions: readonly (ReturnType<typeof regionStats> & Readonly<{ name: string; box: string }>)[]
}>

define({
  name: 'image stats',
  description:
    "Measure an image's colour per named region: each region's pixel count, mean and median RGB and luma (Rec. 709 on the sRGB bytes, 0-255, as Godot's get_luminance), luma spread, the count of hot pixels (luma at least hot) and its brightest pixel. Use it to judge a light, a glow or a colour by numbers, comparing the same regions across shots, instead of a script reading the pixels.",
  schema: z
    .object({
      image: z.string().describe(`The image, ${imageHelp}.`),
      region: regionField,
      hot: z.coerce
        .number()
        .min(0)
        .max(255)
        .default(240)
        .describe('A hot pixel has at least this luma; default 240.'),
    })
    .strict(),
  positional: ['image'],
  job: true,
  dev: true,
  handler: async (ctx, input): Promise<StatsData> => {
    const raster = await load(ctx, input.image)
    return {
      image: input.image,
      size: [raster.width, raster.height],
      hot: input.hot,
      regions: boxes(input.region, raster).map(({ name, box }) => ({
        name,
        box: corners(box),
        ...regionStats(raster, box, input.hot),
      })),
    }
  },
  text: (found) => {
    return [
      `${found.image}: ${found.size[0]}x${found.size[1]}`,
      ...found.regions.map(
        (region) =>
          `${region.name} [${region.box}] ${region.pixels} px: mean ${shown(region.mean)}; median ${shown(region.median)}; spread ${region.spread}; hot ${region.hot} (luma >= ${found.hot}); peak ${region.peak.luma} at ${region.peak.x},${region.peak.y}`,
      ),
    ].join('\n')
  },
})

type DiffData = Readonly<{
  a: string
  b: string
  heatmap: string
  threshold: number
  regions: readonly (ReturnType<typeof regionDiff> & Readonly<{ name: string; box: string }>)[]
}>

define({
  name: 'image diff',
  description:
    "Compare two images of one size per named region: each region's mean RGB and luma in A and in B, the delta (B less A), the mean and largest per-pixel change (a pixel's largest channel change, 0-255) and the count of pixels that changed by more than threshold. Writes a heatmap PNG: A in dim grey, changed pixels red going to yellow as the change grows, each region outlined in cyan. Use it for a before and after of one camera, such as a light on and off.",
  schema: z
    .object({
      a: z.string().describe(`The first image (before), ${imageHelp}.`),
      b: z.string().describe('The second image (after), the same size.'),
      region: regionField,
      threshold: z.coerce
        .number()
        .min(0)
        .max(255)
        .default(8)
        .describe('A pixel changed when a channel moved by more than this; default 8.'),
      heatmap: z
        .string()
        .optional()
        .describe(
          "The heatmap PNG to write, or a folder (ending in /, existing, or with no extension) to write heatmap.png in, where image sheet writes; heatmap.png in the job's folder unless given. An existing file under a .tmp/ folder is replaced; elsewhere it is refused (OUTPUT_EXISTS) unless --overwrite.",
        ),
      overwrite: overwriteField,
    })
    .strict(),
  positional: ['a', 'b'],
  job: true,
  dev: true,
  handler: async (ctx, input): Promise<DiffData> => {
    const [a, b] = await Promise.all([load(ctx, input.a), load(ctx, input.b)])
    if (a.width !== b.width || a.height !== b.height)
      throw new ToolError(
        'IMAGE_SIZE_MISMATCH',
        `${input.a} is ${a.width}x${a.height} but ${input.b} is ${b.width}x${b.height}; crop or shoot them to one size.`,
      )
    const regions = boxes(input.region, a)
    const output = outputPath(ctx, {
      asked: input.heatmap,
      name: 'heatmap.png',
      kind: 'file',
      overwrite: input.overwrite,
      relativeTo: 'shell',
    })
    const named = input.region.length > 0 ? regions.map((region) => region.box) : []
    await encodeImage(ctx, heatmap({ a, b }, named), output)
    jobOf(ctx).artifact(output)
    return {
      a: input.a,
      b: input.b,
      heatmap: output,
      threshold: input.threshold,
      regions: regions.map(({ name, box }) => ({
        name,
        box: corners(box),
        ...regionDiff({ a, b }, box, input.threshold),
      })),
    }
  },
  text: (found) => {
    return [
      `heatmap: ${found.heatmap}`,
      ...found.regions.map(
        (region) =>
          `${region.name} [${region.box}] ${region.pixels} px: A ${shown(region.meanA)}; B ${shown(region.meanB)}; delta ${shown(region.delta)}; change mean ${region.meanChange} max ${region.maxChange}; changed ${region.changed} (over ${found.threshold})`,
      ),
    ].join('\n')
  },
})
