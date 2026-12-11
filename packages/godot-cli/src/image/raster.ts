// Images as 8-bit sRGB pixels for the image commands' measurements: ImageMagick decodes any format
// to a binary PPM, which this reads, and encodes a raster written as PPM to the output's format.
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { ToolError, requireSuccess, run } from '@benfeather-skills/engine-runtime'

import { jobOf, type Context } from '../core/operations.ts'
import { magickOptions } from './magick.ts'

/** An image's pixels: width by height RGB triples, row by row from the top left. */
export type Raster = Readonly<{ width: number; height: number; data: Buffer }>

/**
 * A pixel's luma (0-255) from its sRGB bytes, by Rec. 709's weights, as Godot's get_luminance.
 * @param r - The repositories.
 * @param g - The green channel.
 * @param b - The second.
 * @returns A pixel's luma.
 */
export const luma = (r: number, g: number, b: number): number =>
  0.2126 * r + 0.7152 * g + 0.0722 * b

/**
 * The raster a binary PPM (P6, maxval 255) holds.
 *
 * @param bytes - The bytes.
 * @returns The raster a binary PPM.
 * @throws ToolError INVALID_IMAGE when the bytes are not one.
 */
export function readPpm(bytes: Buffer): Raster {
  // The header is P6, width, height and maxval, split by whitespace, then one whitespace byte.
  const header = /^P6\s+(\d+)\s+(\d+)\s+(\d+)\s/u.exec(bytes.subarray(0, 64).toString('latin1'))
  const [whole, width, height, maxval] = header ?? []
  if (whole === undefined || maxval !== '255')
    throw new ToolError('INVALID_IMAGE', 'ImageMagick did not give an 8-bit binary PPM.')
  const raster = { width: Number(width), height: Number(height) }
  const data = bytes.subarray(whole.length, whole.length + raster.width * raster.height * 3)
  if (data.byteLength !== raster.width * raster.height * 3)
    throw new ToolError('INVALID_IMAGE', 'The PPM is cut short.')
  return { ...raster, data: Buffer.from(data) }
}

/**
 * The raster as a binary PPM.
 * @param raster - The raster.
 * @returns The raster as a binary PPM.
 */
export function writePpm(raster: Raster): Buffer {
  return Buffer.concat([Buffer.from(`P6\n${raster.width} ${raster.height}\n255\n`), raster.data])
}

/**
 * The image's first frame, alpha dropped, as 8-bit sRGB, by way of a PPM in the job's folder.
 * @param ctx - The operation's context.
 * @param source - The source.
 * @returns The image's first frame, alpha dropped, as 8-bit sRGB, by way of a PPM in the job's
 *   folder.
 */
export async function decodeImage(ctx: Context, source: string): Promise<Raster> {
  const ppm = join(jobOf(ctx).directory, `decoded-${process.hrtime.bigint()}.ppm`)
  try {
    requireSuccess(
      await run(
        [
          'magick',
          `${source}[0]`,
          '-alpha',
          'off',
          '-colorspace',
          'sRGB',
          '-depth',
          '8',
          `PPM:${ppm}`,
        ],
        magickOptions(ctx),
      ),
    )
    return readPpm(readFileSync(ppm))
  } finally {
    rmSync(ppm, { force: true })
  }
}

/**
 * Writes the raster as the image `output` names by its extension (PNG, JPEG, ...).
 * @param ctx - The operation's context.
 * @param raster - The raster.
 * @param output - The output.
 */
export async function encodeImage(ctx: Context, raster: Raster, output: string): Promise<void> {
  const ppm = join(jobOf(ctx).directory, `encoded-${process.hrtime.bigint()}.ppm`)
  writeFileSync(ppm, writePpm(raster))
  try {
    requireSuccess(await run(['magick', ppm, output], magickOptions(ctx)))
  } finally {
    rmSync(ppm, { force: true })
  }
}
