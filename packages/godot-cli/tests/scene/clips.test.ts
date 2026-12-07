import { describe, expect, it } from 'vitest'

import { clipsJob } from '../../src/scene/rig.ts'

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

  it('samples the bone filter at the times given, in the frame given', () => {
    expect(
      clipsJob('res://a.glb', '', { bone: 'Hand', times: '0, 0.5', frame: 'Arm', top: 10 }),
    ).toMatchObject({ times: [0, 0.5], frame: 'Arm' })
  })

  it.each([
    { bone: 'Hand', samples: 4, times: '0' },
    { samples: 4 },
    { bone: 'Hand', frame: 'Arm' },
    { bone: 'Hand', times: '0,soon' },
    { bone: 'Hand', times: '-1' },
  ])('refuses a sampling request it cannot honour: %o', (input) => {
    expect(() => clipsJob('res://a.glb', '', { ...input, top: 10 })).toThrow(
      expect.objectContaining({ code: 'INVALID_ARGUMENT' }),
    )
  })
})
