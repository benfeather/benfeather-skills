// A views file's views: where each puts the camera, which are picked, and the sheet's rows.
import { describe, expect, it } from 'vitest'

import { anglesOf } from '../../src/scene/camera-aim.ts'
import { sheetRows } from '../../src/scene/views-outputs.ts'
import { pickViews, viewCamera, viewsFile } from '../../src/scene/views-file.ts'

const file = viewsFile.parse({
  scene: 'res://main.tscn',
  views: [
    { name: 'lawn', at: [0, 2, 0], look: [0, 2, -5], concept: 'res://lawn.jpg', time: 120 },
    { name: 'pool', at: [3, 2, 0], yaw: 90, pitch: -10 },
    { name: 'landing', place: 'LandingView' },
  ],
})

describe('views file', () => {
  it('aims each view by its look or its yaw and pitch, and leaves a view without at to the hook', () => {
    const [lawn, pool, landing] = file.views.map((view) => viewCamera(view))
    expect(anglesOf(lawn?.forward ?? [0, 0, 1]).yaw).toBeCloseTo(0, 6)
    expect(anglesOf(pool?.forward ?? [0, 0, 1]).pitch).toBeCloseTo(-10, 6)
    expect(landing).toEqual({ at: null, forward: null })
  })

  it("keeps a view's own keys for the hook", () => {
    expect(file.views[0]).toMatchObject({ time: 120 })
  })

  it('refuses two views of one name, and picks only views it has', () => {
    const twice = { scene: 'res://a.tscn', views: [{ name: 'a' }, { name: 'a' }] }
    expect(viewsFile.safeParse(twice).success).toBe(false)
    expect(pickViews(file, ['pool']).map((view) => view.name)).toEqual(['pool'])
    expect(() => pickViews(file, ['roof'])).toThrow(/roof/u)
  })

  it('lays out a row per view, concept and before beside the shot, gaps kept', () => {
    const rows = sheetRows(file.views, [{ name: 'lawn', path: '/out/lawn.png' }], {
      concept: (view) => (view.concept === undefined ? null : `/project/${view.name}.jpg`),
      before: '/nowhere',
    })
    expect(rows.every((row) => row.length === rows[0]?.length)).toBe(true)
    expect(rows[0]?.map((tile) => tile.image)).toEqual(['/project/lawn.jpg', null, '/out/lawn.png'])
    expect(rows[1]?.at(-1)?.image).toBeNull()
  })
})
