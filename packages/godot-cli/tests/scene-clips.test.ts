import { describe, expect, it } from 'vitest'

import { clipsJob } from '../src/operations/scene-rig.ts'

describe('scene clips', () => {
  it("asks for each clip's tracks only when a clip or bone filter is given", () => {
    expect(clipsJob('res://a.glb', '', { top: 10 })).toMatchObject({
      clip: '',
      bone: '',
      rootBone: '',
      detail: false,
    })
    expect(clipsJob('res://a.glb', '', { clip: 'walk', top: 10 }).detail).toBe(true)
    expect(clipsJob('res://a.glb', '', { bone: '*Hand*', top: 10 }).detail).toBe(true)
    expect(clipsJob('res://a.glb', 'res://b.tres', { rootBone: 'Hips', top: 10 })).toMatchObject({
      rootBone: 'Hips',
      other: 'res://b.tres',
    })
  })
})
