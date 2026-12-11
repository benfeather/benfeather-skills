import { describe, expect, it } from 'vitest'

import { clipsText, globMatches, rigText, type Bone } from '../../src/scene/rig-text.ts'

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
    const selected = rigText({
      scene: 'res://a.glb',
      bone: '{Hips,*Right*}',
      skeletons: [skeleton],
    })
    expect(selected).toContain('Hips')
    expect(selected).toContain('RightHand')
    expect(selected).not.toContain('LeftHand')
  })

  it("shows a bone's scale only when it is not 1", () => {
    const scaled = { ...bone(0, 'Hips', '', 0), scale: [2, 1, 1] as const }
    const text = rigText({ scene: 'res://a.glb', bone: '', skeletons: [skeleton] })
    expect(text).not.toContain('scale')
    expect(
      rigText({ scene: 'res://a.glb', bone: '', skeletons: [{ ...skeleton, bones: [scaled] }] }),
    ).toContain('scale (2, 1, 1)')
  })

  it("says what each mesh is skinned to, and lists each player's clips under its library", () => {
    const mesh = { path: 'Body', skeleton: '', surfaces: 1, materials: ['Skin'] }
    const text = rigText({
      scene: 'res://a.glb',
      bone: '',
      meshes: [
        { ...mesh, skinned: true, blendShapes: 2 },
        { ...mesh, path: 'Hat', skinned: false, blendShapes: 0 },
      ],
      attachments: [{ path: 'Sword', bone: 'RightHand' }],
      players: [
        {
          path: 'AnimationPlayer',
          root: '..',
          libraries: [{ name: '', clips: [{ name: 'walk', length: 1, loop: 'none', tracks: 3 }] }],
        },
      ],
    })
    expect(text).toMatch(/mesh Body: skinned to \?.*2 blend shapes/u)
    expect(text).toMatch(/mesh Hat: not skinned[^\n]*\]$/mu)
    expect(text).toContain('attachment Sword on RightHand')
    expect(text).toMatch(/library "": 1 clips\n {2}walk /u)
  })

  it('cuts a long rig, saying how to narrow it', () => {
    const bones = Array.from({ length: 1000 }, (_, at) => bone(at, `Bone${at}`, '', 0))
    const text = rigText({ scene: 'res://a.glb', bone: '', skeletons: [{ ...skeleton, bones }] })
    expect(text).not.toContain('Bone999')
    expect(text).toContain('--bone')
  })
})

/** A clip of no tracks, as scene clips reports it. */
const idle = {
  name: 'idle',
  length: 1,
  loop: 'linear',
  step: 0.03,
  tracks: 0,
  types: {},
  root: null,
}

describe('scene clips text', () => {
  it('names the clips there are when the filter matches none', () => {
    const text = clipsText({ scene: 'res://a.glb', other: '', clips: [], names: ['walk', 'run'] })
    expect(text).toContain('walk, run')
  })

  it('says how to name a root bone when a clip has no root track', () => {
    expect(clipsText({ scene: 'res://a.glb', other: '', clips: [idle] })).toContain('--root-bone')
  })

  it("lists a clip's tracks under it, marking the compressed ones", () => {
    const track = {
      path: 'Skeleton3D:Hips',
      type: 'rotation_3d',
      keys: 2,
      interpolation: 1,
      compressed: true,
      times: [0, 1] as const,
      first: 'a',
      last: 'b',
    }
    const clip = { ...idle, tracks: 1, types: { rotation_3d: 1 }, trackList: [track] }
    const text = clipsText({ scene: 'res://a.glb', other: '', clips: [clip] })
    expect(text).toMatch(/^idle .*\n {2}Skeleton3D:Hips rotation_3d compressed: 2 keys/mu)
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
          onlyTheirs: ['Skeleton3D:Spine (scale)'],
          largest: [{ track: 'Skeleton3D:Hips (position)', max: 1, at: 1, keys: [2, 2] }],
        },
        { clip: '', other: 'run', missing: true },
      ],
    })
    expect(text).toContain('only here: Skeleton3D:Hips (rotation)')
    expect(text).toContain('Skeleton3D:Hips (position): up to 1 at 1 s')
    expect(text).toContain('only in the other: run')
    expect(text).toContain('only in the other: Skeleton3D:Spine (scale)')
  })
})

describe('scene clips sampled poses text', () => {
  const clip = {
    name: 'idle',
    length: 1,
    loop: 'linear',
    step: 0.03,
    tracks: 0,
    types: {},
    root: null,
  }

  it("names a sampled bone's frame and its mean, or why it couldn't be sampled", () => {
    const pose = {
      rotation: [0, 0, 0, 1] as const,
      degrees: [0, 0, 0] as const,
      yAxis: [0, 1, 0] as const,
      origin: [0, 0, 0] as const,
    }
    const bones = [{ bone: 'Hand', samples: [pose], mean: { ...pose, spreadDegrees: 4 } }]
    const sampled = { ...clip, bonePoses: { frame: 'Arm', times: [0], bones } }
    const missing = { ...clip, name: 'run', bonePoses: { unavailable: 'no skeleton' } }
    const text = clipsText({ scene: 'res://a.glb', other: '', clips: [sampled, missing] })
    expect(text).toMatch(/Arm.*\n {4}Hand: .*spread 4 deg/u)
    expect(text).toContain('no skeleton')
  })

  it("gives a clip's root travel, its feet's lowest points and its sampled poses in skeleton space", () => {
    const zero = [0, 0, 0] as const
    const root = {
      bone: 'Hips',
      start: zero,
      end: zero,
      travel: [2, 0, 0] as const,
      ground: 2,
      farthest: 2,
      turn: 0,
    }
    const pose = {
      rotation: [0, 0, 0, 1] as const,
      degrees: zero,
      yAxis: [0, 1, 0] as const,
      origin: zero,
    }
    const track = {
      path: 'Skeleton3D:LeftFoot',
      type: 'rotation_3d',
      keys: 2,
      interpolation: 1,
      compressed: false,
      times: [0, 1] as const,
      first: 'a',
      last: 'b',
      swingDegrees: 90,
    }
    const feet = { feet: [{ bone: 'LeftFoot', minY: 0, maxY: 0.2, minAt: 0.5 }], samples: 4 }
    const bonePoses = {
      frame: 'skeleton',
      times: [],
      bones: [{ bone: 'Hips', samples: [], mean: { ...pose, spreadDegrees: 0 } }],
    }
    const walk = { ...idle, name: 'walk', root, footHeight: feet, bonePoses, trackList: [track] }
    const gone = { ...idle, footHeight: { unavailable: 'no mesh' } }
    const text = clipsText({ scene: 'res://a.glb', other: '', clips: [walk, gone] })
    expect(text).toContain('root Hips moves (2, 0, 0)')
    expect(text).toContain('LeftFoot lowest mesh vertex: Y 0 to 0.2 units')
    expect(text).toContain('foot mesh height unavailable (no mesh)')
    expect(text).toContain('0 samples, 0 to 0 s, in skeleton space')
    expect(text).toContain('rotation_3d: 2 keys 0..1 s, a -> b; swing 90 deg')
  })

  it('names a clip only this side has, and compares a pair the runner gave no detail of', () => {
    const text = clipsText({
      scene: 'res://a.glb',
      other: 'res://b.tres',
      diff: [
        { clip: 'jump', other: '', missing: true },
        { clip: 'walk', other: 'walk', missing: false },
      ],
    })
    expect(text).toContain('no clip matches; its clips: ')
    expect(text).toContain('only here: jump')
    expect(text).toContain('walk vs walk: 0 s vs 0 s')
    expect(clipsText({ scene: 'res://a.glb', other: 'res://b.tres' })).toContain('compared with')
  })
})
