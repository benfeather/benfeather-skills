// The boxes the image commands take: x0,y0,x1,y1 in pixels or percentages of the image's size,
// named for stats and diff as NAME=x0,y0,x1,y1.
import { ToolError } from '@benfeather-skills/engine-runtime'

/** A box in pixels: x0 and y0 inclusive, x1 and y1 exclusive, inside its image. */
export type Box = Readonly<{ x0: number; y0: number; x1: number; y1: number }>
/** A named box as given, its corners still unresolved against an image. */
export type Region = Readonly<{ name: string; spec: string }>

const coordinate = /^\d+(\.\d+)?%?$/u

/** The help text every box field shares. */
export const boxHelp =
  'x0,y0,x1,y1: the top left corner, then the bottom right (exclusive), each in pixels or as a percentage of the width or height, such as 30%,20%,65%,70%.'

/**
 * The box a spec names in a width by height image, clamped to the image.
 *
 * @param spec - The spec.
 * @param width - The width.
 * @param height - The height.
 * @returns The box a spec names in a width by height image, clamped to the image.
 * @throws ToolError INVALID_ARGUMENT when the spec is not four coordinates or encloses nothing.
 */
export function resolveBox(spec: string, width: number, height: number): Box {
  const parts = spec.split(',').map((part) => part.trim())
  if (parts.length !== 4 || !parts.every((part) => coordinate.test(part)))
    throw new ToolError('INVALID_ARGUMENT', `Box ${spec} is not ${boxHelp}`)
  const [x0, y0, x1, y1] = parts.map((part, at) => {
    const size = at % 2 === 0 ? width : height
    const value = part.endsWith('%') ? (Number(part.slice(0, -1)) / 100) * size : Number(part)
    return Math.min(size, Math.max(0, Math.round(value)))
  })
  if (
    x0 === undefined ||
    y0 === undefined ||
    x1 === undefined ||
    y1 === undefined ||
    x1 <= x0 ||
    y1 <= y0
  )
    throw new ToolError(
      'INVALID_ARGUMENT',
      `Box ${spec} encloses no pixels of the ${width}x${height} image (x1 and y1 must exceed x0 and y0).`,
    )
  return { x0, y0, x1, y1 }
}

/**
 * Each NAME=x0,y0,x1,y1 as a region; one with no name is named by its box.
 * @param given - What was given.
 * @returns Each NAME=x0,y0,x1,y1 as a region.
 */
export function parseRegions(given: readonly string[]): Region[] {
  const regions = given.map((text) => {
    const at = text.lastIndexOf('=')
    return at < 0
      ? { name: text, spec: text }
      : { name: text.slice(0, at), spec: text.slice(at + 1) }
  })
  const names = regions.map((region) => region.name)
  const repeated = names.find((name, at) => names.indexOf(name) !== at)
  if (repeated !== undefined)
    throw new ToolError('INVALID_ARGUMENT', `Two regions are named ${repeated}.`)
  return regions
}

/** The whole image, as the region stats and diff measure given none. */
export const wholeImage: Region = { name: 'image', spec: '0,0,100%,100%' }
