// ImageMagick as the image commands run it: in the checkout, under the run's environment and
// signal.
import { requireSuccess, run } from '@benfeather-skills/engine-runtime'

import { present } from '../core/narrow.ts'
import type { Context } from '../core/operations.ts'

/**
 * How magick runs for an operation.
 *
 * @param ctx - The operation's context.
 * @returns The process options: the checkout, the environment and the signal.
 */
export const magickOptions = (
  ctx: Context,
): Readonly<{ cwd: string; env: Context['env']; signal: AbortSignal }> => ({
  cwd: ctx.ws.root,
  env: ctx.env,
  signal: ctx.signal,
})

/**
 * The image's width and height, by magick identify.
 *
 * @param ctx - The operation's context.
 * @param source - The image.
 * @returns Its width and height in pixels.
 */
export async function imageSize(ctx: Context, source: string): Promise<readonly [number, number]> {
  const result = requireSuccess(
    await run(['magick', 'identify', '-format', '%w %h', `${source}[0]`], magickOptions(ctx)),
  )
  const size = /^(\d+) (\d+)$/u.exec(result.output.trim())
  return [Number(present(size?.[1], 'a width')), Number(present(size?.[2], 'a height'))]
}
