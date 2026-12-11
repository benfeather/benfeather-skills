// image stats and image diff on real files through ImageMagick, as text and as their refusals.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import { renderResult } from '../../src/core/render.ts'
import { readPpm, writePpm } from '../../src/image/raster.ts'
import { loadOperations } from '../../src/registry.ts'
import { useFixtures } from '../support/fixtures.ts'

await loadOperations()

const setup = useFixtures()
const magick = Bun.which('magick') !== null

/**
 * A project holding flat grey shots of the sizes given, each named for its level.
 * @returns A project holding flat grey shots of the sizes given, each named for its level.
 */
function shots(...sizes: readonly (readonly [number, number, number])[]): string {
  const f = setup({ 'project.godot': 'config_version=5\n' })
  mkdirSync(join(f.ws.root, 'shots'))
  for (const [width, height, level] of sizes)
    writeFileSync(
      join(f.ws.root, `shots/${level}.ppm`),
      writePpm({ width, height, data: Buffer.alloc(width * height * 3, level) }),
    )
  return f.ws.root
}

it.skipIf(!magick)(
  'measures the whole image when no region is named, as a line of text',
  async () => {
    const root = shots([4, 2, 100])
    const stats = await execute('image stats', { image: 'shots/100.ppm' }, root)
    expect(stats.data).toMatchObject({ size: [4, 2], regions: [{ box: '0,0,4,2', pixels: 8 }] })
    const text = renderResult(stats, root)
    expect(text).toMatch(/^shots\/100\.ppm: 4x2$/mu)
    expect(text).toContain('mean 100,100,100 luma 100')
  },
)

it.skipIf(!magick)('diffs two images into a heatmap of no regions, as text', async () => {
  const root = shots([4, 2, 100])
  writeFileSync(
    join(root, 'shots/150.ppm'),
    writePpm({ width: 4, height: 2, data: Buffer.alloc(24, 150) }),
  )
  const diff = await execute('image diff', { a: 'shots/100.ppm', b: 'shots/150.ppm' }, root)
  expect(diff.error).toBeNull()
  const text = renderResult(diff, root)
  expect(text).toMatch(/^heatmap: /u)
  expect(text).toContain('delta 50,50,50 luma 50')
})

it.skipIf(!magick)('refuses to diff images of two sizes', async () => {
  const root = shots([4, 2, 100], [2, 2, 150])
  const diff = await execute('image diff', { a: 'shots/100.ppm', b: 'shots/150.ppm' }, root)
  expect(diff.error).toMatchObject({ code: 'IMAGE_SIZE_MISMATCH' })
})

it('refuses bytes that are no 8-bit binary PPM, or one cut short', () => {
  expect(() => readPpm(Buffer.from('P3\n1 1\n255\n0 0 0\n'))).toThrow('8-bit binary PPM')
  expect(() => readPpm(Buffer.from('P6\n2 2\n255\n\u0000\u0000\u0000'))).toThrow('cut short')
})
