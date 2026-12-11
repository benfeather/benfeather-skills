// image crop on real files through ImageMagick: the tile alone, or the tiles laid out and captioned.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { ownEnv } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import { writePpm } from '../../src/image/raster.ts'
import { loadOperations } from '../../src/registry.ts'
import { useFixtures } from '../support/fixtures.ts'

await loadOperations()

const setup = useFixtures()
const magick = Bun.which('magick') !== null
const canCaption = magick && (ownEnv()['CONTACT_SHEET_FONT'] ?? '') !== ''

/**
 * A project holding two 8x4 shots, a.ppm and b.ppm, each one flat colour.
 * @returns A project holding two 8x4 shots, a.ppm and b.ppm, each one flat colour.
 */
function shots(): string {
  const f = setup({ 'project.godot': 'config_version=5\n' })
  mkdirSync(join(f.ws.root, 'shots'))
  for (const [name, level] of [
    ['a', 40],
    ['b', 200],
  ] as const)
    writeFileSync(
      join(f.ws.root, `shots/${name}.ppm`),
      writePpm({ width: 8, height: 4, data: Buffer.alloc(8 * 4 * 3, level) }),
    )
  return f.ws.root
}

it('refuses a zoom and a width together', async () => {
  const crop = await execute('image crop', { images: ['a.ppm'], zoom: 2, width: 4 }, shots())
  expect(crop.error).toMatchObject({ code: 'INVALID_ARGUMENT' })
})

it.skipIf(!magick)('writes one whole image, resized to a width, as the tile itself', async () => {
  const root = shots()
  const crop = await execute(
    'image crop',
    { images: ['shots/a.ppm'], width: 4, out: 'out/one.png' },
    root,
  )
  expect(crop.data).toMatchObject({ images: 1, columns: 1, boxes: ['whole'] })
  expect(existsSync(join(root, 'out/one.png'))).toBe(true)
})

it.skipIf(!canCaption)(
  'lays out boxes from several images, captioned by label or by file name',
  async () => {
    const root = shots()
    const crop = await execute(
      'image crop',
      {
        images: ['shots/a.ppm=Before', 'shots/b.ppm'],
        box: '0,0,4,4',
        label: true,
        out: 'out/two.png',
      },
      root,
    )
    expect(crop.data).toMatchObject({ images: 2, boxes: ['0,0,4,4', '0,0,4,4'] })
    expect(existsSync(join(root, 'out/two.png'))).toBe(true)
  },
)
