import { describe, expect, it } from 'vitest'

import { clipsText, globMatches, rigText, type Bone } from '../src/operations/scene-rig-text.ts'

const bone = (index: number, name: string, parent: string, depth: number): Bone => ({
  index,
  name,
  parent,
  depth,
  origin: [0, 1, 0],
  rotation: [0, 0, 0],
  scale: [1, 1, 1],
  global: [0, 1, 0],
})

const skeleton = {
  path: 'Armature/Skeleton3D',
  motionScale: 1,
  bones: [bone(0, 'Hips', '', 0), bone(1, 'LeftHand', 'Hips', 1), bone(2, 'RightHand', 'Hips', 1)],
}

describe('globs', () => {
  it('matches * and ? without case, and treats other characters literally', () => {
    expect(globMatches('LeftHand', '*hand')).toBe(true)
    expect(globMatches('Bone.001', 'Bone.00?')).toBe(true)
    expect(globMatches('Bone_001', 'Bone.001')).toBe(false)
  })
})

describe('scene rig text', () => {
  it('indents each bone under its parent, and keeps only the bones the filter matches', () => {
    const all = rigText({ scene: 'res://a.glb', bone: '', skeletons: [skeleton] })
    expect(all).toMatch(/\n {2}\[0\] Hips.*\n {4}\[1\] LeftHand/u)
    const hands = rigText({ scene: 'res://a.glb', bone: '*Left*', skeletons: [skeleton] })
    expect(hands).toContain('LeftHand')
    expect(hands).not.toContain('RightHand')
    expect(hands).toContain('3 bones, 1 matching')
  })
})

describe('scene clips text', () => {
  it('names the clips there are when the filter matches none', () => {
    const text = clipsText({ scene: 'res://a.glb', other: '', clips: [], names: ['walk', 'run'] })
    expect(text).toContain('walk, run')
  })

  it('says how to name a root bone when a clip has no root track', () => {
    const clip = {
      name: 'idle',
      length: 1,
      loop: 'linear',
      step: 0.03,
      tracks: 0,
      types: {},
      root: null,
    }
    expect(clipsText({ scene: 'res://a.glb', other: '', clips: [clip] })).toContain('--root-bone')
  })

  it('lists for a compared pair the tracks one side lacks and the largest differences', () => {
    const text = clipsText({
      scene: 'res://a.glb',
      other: 'res://b.tres',
      clips: [],
      names: [],
      diff: [
        {
          clip: 'walk',
          other: 'walk',
          missing: false,
          lengths: [1, 1.2],
          tracks: [2, 1],
          onlyOurs: ['Skeleton3D:Hips (rotation)'],
          onlyTheirs: [],
          largest: [{ track: 'Skeleton3D:Hips (position)', max: 1, at: 1, keys: [2, 2] }],
        },
        { clip: '', other: 'run', missing: true },
      ],
    })
    expect(text).toContain('only here: Skeleton3D:Hips (rotation)')
    expect(text).toContain('Skeleton3D:Hips (position): up to 1 at 1 s')
    expect(text).toContain('only in the other: run')
  })
})
