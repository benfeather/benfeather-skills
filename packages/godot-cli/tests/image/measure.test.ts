import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import { parseRegions, resolveBox } from '../../src/image/box.ts'
import { tileCommand } from '../../src/image/crop.ts'
import { heatmap, regionDiff, regionStats } from '../../src/image/measure.ts'
import { readPpm, writePpm, type Raster } from '../../src/image/raster.ts'
import { loadOperations } from '../../src/registry.ts'
import { fixture } from '../support/fixtures.ts'

await loadOperations()

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

/**
 * A width by height raster whose pixel at x,y is the colour `paint` gives.
 * @param width - The width.
 * @param height - The height.
 * @param paint - The paint.
 * @returns A width by height raster whose pixel at x,y is the colour `paint` gives.
 */
function raster(
  width: number,
  height: number,
  paint: (x: number, y: number) => readonly [number, number, number],
): Raster {
  const data = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) data.set(paint(x, y), (y * width + x) * 3)
  return { width, height, data }
}

/** Dark on the left half, a bright patch at the right. */
const scene = raster(8, 4, (x) => (x < 4 ? [10, 20, 30] : [250, 250, 250]))
const whole = { x0: 0, y0: 0, x1: 8, y1: 4 }

describe('boxes', () => {
  it('reads pixels or percentages, and clamps them to the image', () => {
    expect(resolveBox('0,0,50%,100%', 8, 4)).toEqual({ x0: 0, y0: 0, x1: 4, y1: 4 })
    expect(resolveBox('2,1,99,99', 8, 4)).toEqual({ x0: 2, y0: 1, x1: 8, y1: 4 })
  })

  it('refuses a box that encloses nothing or is not four coordinates', () => {
    expect(() => resolveBox('5,0,5,4', 8, 4)).toThrow('encloses no pixels')
    expect(() => resolveBox('20,20,30,30', 8, 4)).toThrow('encloses no pixels')
    expect(() => resolveBox('1,2,3', 8, 4)).toThrow('x0,y0,x1,y1')
  })

  it('names a region by what comes before its last =, and refuses a name twice', () => {
    expect(parseRegions(['lamp=a=1,1,2,2', '0,0,1,1'])).toEqual([
      { name: 'lamp=a', spec: '1,1,2,2' },
      { name: '0,0,1,1', spec: '0,0,1,1' },
    ])
    expect(() => parseRegions(['a=0,0,1,1', 'a=1,1,2,2'])).toThrow('Two regions')
  })
})

describe('region stats', () => {
  it('finds the hot pixels and the brightest point, and a median from the larger half', () => {
    const stats = regionStats(scene, whole, 240)
    expect(stats.hot).toBe(16)
    expect(stats.peak).toMatchObject({ x: 4, y: 0 })
    expect(stats.median.luma).toBeLessThan(stats.mean.luma)
    expect(regionStats(scene, { ...whole, x1: 4 }, 240).spread).toBe(0)
  })
})

describe('region diff', () => {
  const after = raster(8, 4, (x) => (x < 4 ? [10, 20, 30] : [200, 250, 250]))

  it('counts only the pixels that moved past the threshold, and signs the delta B less A', () => {
    const diff = regionDiff({ a: scene, b: after }, whole, 8)
    expect(diff.changed).toBe(16)
    expect(diff.delta.r).toBeLessThan(0)
    expect(diff.delta.g).toBe(0)
    expect(regionDiff({ a: scene, b: after }, whole, 60).changed).toBe(0)
  })

  it('tints changed pixels red and outlines the regions', () => {
    const map = heatmap({ a: scene, b: after }, [{ x0: 0, y0: 0, x1: 2, y1: 2 }])
    const pixel = (x: number, y: number) => [
      ...map.data.subarray((y * 8 + x) * 3, (y * 8 + x) * 3 + 3),
    ]
    const [red = 0, green = 0] = pixel(6, 2)
    expect(red).toBeGreaterThan(green)
    expect(pixel(0, 0)).toEqual([0, 255, 255])
  })
})

describe('rasters', () => {
  it('reads back the PPM it writes', () => {
    expect(readPpm(writePpm(scene))).toEqual(scene)
  })

  it('cuts, scales and captions a tile in that order', () => {
    const command = tileCommand(
      {
        source: 'a.png',
        box: { x0: 1, y0: 2, x1: 5, y1: 4 },
        scale: { zoom: 3, filter: 'Point' },
        caption: '50%',
      },
      'mono.ttf',
      'tile.png',
    )
    const at = (word: string) => command.indexOf(word)
    expect(command[at('-crop') + 1]).toBe('4x2+1+2')
    expect(command[at('-resize') + 1]).toBe('300%')
    expect(at('-crop')).toBeLessThan(at('-resize'))
    expect(at('-resize')).toBeLessThan(at('-annotate'))
    expect(command).toContain(' 50%% ')
    expect(() =>
      tileCommand(
        { source: 'a.png', box: null, scale: { filter: 'Point' }, caption: 'x' },
        null,
        't.png',
      ),
    ).toThrow('font')
  })
})

const magick = Bun.which('magick') !== null

it.skipIf(!magick)('image diff and image crop write their images from real files', async () => {
  const repo = fixture({ 'project.godot': 'config_version=5\n' })
  cleanup.push(repo.close)
  const root = repo.ws.root
  mkdirSync(join(root, 'shots'))
  writeFileSync(join(root, 'shots/a.ppm'), writePpm(scene))
  writeFileSync(join(root, 'shots/b.ppm'), writePpm(raster(8, 4, () => [10, 20, 30])))
  const diff = await execute(
    'image diff',
    {
      a: 'shots/a.ppm',
      b: 'shots/b.ppm',
      region: ['patch=50%,0,100%,100%'],
      heatmap: 'out/heat.png',
    },
    root,
  )
  expect(diff.error).toBeNull()
  expect(existsSync(join(root, 'out/heat.png'))).toBe(true)
  const crop = await execute(
    'image crop',
    { images: ['shots/a.ppm', 'shots/b.ppm'], box: '0,0,4,4', zoom: 2, out: 'out/crop.jpg' },
    root,
  )
  expect(crop.error).toBeNull()
  expect(existsSync(join(root, 'out/crop.jpg'))).toBe(true)
  const stats = await execute('image stats', { image: 'out/heat.png', region: ['x=0,0,1,1'] }, root)
  expect(stats.error).toBeNull()
})
